import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core';
import {
  ImageAnnotator,
  UserSelectAction,
  createImageAnnotator
} from '@annotorious/annotorious';
import { LucideAngularModule } from 'lucide-angular';
import {
  AnnotationTool,
  DatasetImage,
  ImageAnnotation,
  LabelDefinition
} from '../../models/annotation.models';
import {
  createTagBody,
  getAnnotationColor,
  isPendingAnnotation,
  toRgba,
  withPendingStatus,
  withReadyStatus
} from '../../shared/annotation-utils';

interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
}

interface RelabelRequest {
  annotationId: string;
  clientX: number;
  clientY: number;
}

@Component({
  selector: 'app-annotorious-stage',
  standalone: true,
  imports: [LucideAngularModule],
  templateUrl: './annotorious-stage.component.html',
  styleUrl: './annotorious-stage.component.scss'
})
export class AnnotoriousStageComponent {
  readonly image = input.required<DatasetImage>();
  readonly zoom = input(1);
  readonly labels = input<LabelDefinition[]>([]);
  readonly selectedAnnotationId = input<string | null>(null);
  readonly tool = input<AnnotationTool>('rectangle');
  readonly overlaysVisible = input(true);

  readonly annotationsChange = output<ImageAnnotation[]>();
  readonly selectionChange = output<string | null>();
  readonly pendingAnnotationChange = output<string | null>();
  readonly relabelRequest = output<RelabelRequest>();
  readonly historyStateChange = output<HistoryState>();

  protected readonly imageError = signal(false);
  private readonly viewportSize = signal({ width: 0, height: 0 });

  private readonly destroyRef = inject(DestroyRef);
  private readonly shellElement = viewChild<ElementRef<HTMLDivElement>>('shellElement');
  private readonly imageElement = viewChild<ElementRef<HTMLImageElement>>('imageElement');
  private annotator: ImageAnnotator<ImageAnnotation, ImageAnnotation> | null = null;
  private annotatorAssetKey: string | null = null;
  private internalSelectionSync = false;
  private decorationFrame: number | null = null;
  private pendingAnnotationId: string | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private observedShell: HTMLDivElement | null = null;

  protected readonly hasImageError = computed(() => this.imageError());
  private readonly imageAssetKey = computed(() => {
    const image = this.image();
    return `${image.id}::${image.src}`;
  });
  protected readonly renderSize = computed(() => {
    const image = this.image();
    const viewport = this.viewportSize();
    const zoom = this.zoom();
    const sourceWidth = image.width;
    const sourceHeight = image.height;

    if (!sourceWidth || !sourceHeight) {
      return { width: 0, height: 0 };
    }

    const availableWidth = Math.max((viewport.width || sourceWidth) - 48, 240);
    const availableHeight = Math.max((viewport.height || sourceHeight) - 48, 240);
    const fitScale = Math.min(availableWidth / sourceWidth, availableHeight / sourceHeight, 1);
    const baseScale = Number.isFinite(fitScale) && fitScale > 0 ? fitScale : 1;

    return {
      width: Math.max(1, Math.round(sourceWidth * baseScale * zoom)),
      height: Math.max(1, Math.round(sourceHeight * baseScale * zoom))
    };
  });

  constructor() {
    effect(() => {
      this.imageAssetKey();
      this.imageError.set(false);
      this.pendingAnnotationId = null;
      this.destroyAnnotator();
    }, { allowSignalWrites: true });

    effect(() => {
      const shell = this.shellElement()?.nativeElement;
      if (!shell) {
        return;
      }

      this.observeShell(shell);
    }, { allowSignalWrites: true });

    effect(() => {
      const selectedId = this.selectedAnnotationId();
      if (!this.annotator || this.internalSelectionSync) {
        return;
      }

      const currentSelected = this.annotator.getSelected()[0]?.id ?? null;
      if (selectedId === currentSelected) {
        this.scheduleAnnotationDecorationSync();
        return;
      }

      if (selectedId) {
        this.annotator.setSelected(selectedId, this.tool() === 'edit');
      } else {
        this.annotator.cancelSelected();
      }

      this.scheduleAnnotationDecorationSync();
    }, { allowSignalWrites: true });

    effect(() => {
      const visible = this.overlaysVisible();
      this.annotator?.setVisible(visible);
    }, { allowSignalWrites: true });

    effect(() => {
      const tool = this.tool();
      if (this.annotator) {
        this.applyToolMode(tool);
      }
    }, { allowSignalWrites: true });

    this.destroyRef.onDestroy(() => {
      this.resizeObserver?.disconnect();
      this.destroyAnnotator();
    });
  }

  protected handleImageLoad(): void {
    this.imageError.set(false);
    this.syncViewportSize();
    if (this.annotatorAssetKey === this.imageAssetKey()) {
      return;
    }

    this.initializeAnnotator();
  }

  protected handleImageError(): void {
    this.imageError.set(true);
    this.destroyAnnotator();
  }

  focusAnnotation(annotationId: string, editable = true): void {
    if (!this.annotator) {
      return;
    }

    this.annotator.setSelected(annotationId, editable);
    this.scheduleAnnotationDecorationSync();
  }

  confirmPendingAnnotation(label: LabelDefinition): void {
    if (!this.annotator || !this.pendingAnnotationId) {
      return;
    }

    const annotation = this.annotator.getAnnotationById(this.pendingAnnotationId);
    if (!annotation) {
      return;
    }

    const updatedAnnotation: ImageAnnotation = withReadyStatus({
      ...(annotation as ImageAnnotation),
      bodies: [createTagBody(annotation.id, label)]
    });

    this.annotator.updateAnnotation(updatedAnnotation);
    this.pendingAnnotationId = null;
    this.pendingAnnotationChange.emit(null);
    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  }

  relabelAnnotation(annotationId: string, label: LabelDefinition): void {
    if (!this.annotator) {
      return;
    }

    const annotation = this.annotator.getAnnotationById(annotationId);
    if (!annotation) {
      return;
    }

    const updatedAnnotation: ImageAnnotation = withReadyStatus({
      ...(annotation as ImageAnnotation),
      bodies: [createTagBody(annotationId, label)]
    });

    this.annotator.updateAnnotation(updatedAnnotation);
    if (this.pendingAnnotationId === annotationId) {
      this.pendingAnnotationId = null;
      this.pendingAnnotationChange.emit(null);
    }

    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  }

  cancelPendingAnnotation(): void {
    if (!this.annotator || !this.pendingAnnotationId) {
      return;
    }

    this.annotator.removeAnnotation(this.pendingAnnotationId);
    this.pendingAnnotationId = null;
    this.pendingAnnotationChange.emit(null);
    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  }

  deleteSelectedAnnotation(): void {
    const selectedId = this.selectedAnnotationId();
    if (!this.annotator || !selectedId) {
      return;
    }

    this.annotator.removeAnnotation(selectedId);
    if (this.pendingAnnotationId === selectedId) {
      this.pendingAnnotationId = null;
      this.pendingAnnotationChange.emit(null);
    }

    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  }

  undo(): void {
    if (!this.annotator || !this.annotator.canUndo()) {
      return;
    }

    this.annotator.undo();
    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  }

  redo(): void {
    if (!this.annotator || !this.annotator.canRedo()) {
      return;
    }

    this.annotator.redo();
    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  }

  private initializeAnnotator(): void {
    const imageElement = this.imageElement()?.nativeElement;
    if (!imageElement || !imageElement.complete || imageElement.naturalWidth === 0) {
      return;
    }

    this.destroyAnnotator();

    const annotator = createImageAnnotator<ImageAnnotation, ImageAnnotation>(imageElement, {
      drawingEnabled: false,
      drawingMode: 'drag',
      theme: 'light',
      userSelectAction: UserSelectAction.EDIT,
      style: (annotation, state) => {
        const color = getAnnotationColor(annotation as ImageAnnotation, this.labels());
        const selected = Boolean(state?.selected);
        const pending = isPendingAnnotation(annotation as ImageAnnotation);

        return {
          fill: pending ? toRgba(color, 0.08) : toRgba(color, selected ? 0.18 : 0.14),
          fillOpacity: 1,
          stroke: color,
          strokeOpacity: 1,
          strokeWidth: selected ? 2.5 : pending ? 2.2 : 1.8
        };
      }
    });

    annotator.setAnnotations(this.image().annotations, true);
    this.bindLifecycleEvents(annotator);
    this.annotator = annotator;
    this.annotatorAssetKey = this.imageAssetKey();
    this.applyToolMode(this.tool());
    annotator.setVisible(this.overlaysVisible());

    if (this.selectedAnnotationId()) {
      annotator.setSelected(this.selectedAnnotationId()!, this.tool() === 'edit');
    }

    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  }

  private bindLifecycleEvents(annotator: ImageAnnotator<ImageAnnotation, ImageAnnotation>): void {
    annotator.on('clickAnnotation', this.onClickAnnotation);
    annotator.on('createAnnotation', this.onCreateAnnotation);
    annotator.on('updateAnnotation', this.onUpdateAnnotation);
    annotator.on('deleteAnnotation', this.onDeleteAnnotation);
    annotator.on('selectionChanged', this.onSelectionChanged);
  }

  private readonly onClickAnnotation = (
    annotation: ImageAnnotation,
    originalEvent: PointerEvent
  ): void => {
    if (this.tool() !== 'edit' || isPendingAnnotation(annotation)) {
      return;
    }

    this.relabelRequest.emit({
      annotationId: annotation.id,
      clientX: originalEvent.clientX,
      clientY: originalEvent.clientY
    });
  };

  private readonly onCreateAnnotation = (annotation: ImageAnnotation): void => {
    if (!this.annotator) {
      return;
    }

    const pendingAnnotation = withPendingStatus(annotation);
    this.annotator.updateAnnotation(pendingAnnotation);
    this.pendingAnnotationId = pendingAnnotation.id;
    this.pendingAnnotationChange.emit(pendingAnnotation.id);
    this.selectionChange.emit(pendingAnnotation.id);
    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  };

  private readonly onUpdateAnnotation = (): void => {
    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  };

  private readonly onDeleteAnnotation = (annotation: ImageAnnotation): void => {
    if (this.pendingAnnotationId === annotation.id) {
      this.pendingAnnotationId = null;
      this.pendingAnnotationChange.emit(null);
    }

    this.selectionChange.emit(this.annotator?.getSelected()[0]?.id ?? null);
    this.emitAnnotations();
    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  };

  private readonly onSelectionChanged = (annotations: ImageAnnotation[]): void => {
    this.internalSelectionSync = true;
    this.selectionChange.emit(annotations[0]?.id ?? null);
    this.internalSelectionSync = false;
    this.scheduleAnnotationDecorationSync();
  };

  private applyToolMode(tool: AnnotationTool): void {
    if (!this.annotator) {
      return;
    }

    switch (tool) {
      case 'rectangle':
        this.annotator.setDrawingTool('rectangle');
        this.annotator.setDrawingEnabled(true);
        this.annotator.setUserSelectAction(UserSelectAction.NONE);
        break;
      case 'polygon':
        this.annotator.setDrawingTool('polygon');
        this.annotator.setDrawingEnabled(true);
        this.annotator.setUserSelectAction(UserSelectAction.NONE);
        break;
      case 'edit':
        this.annotator.setDrawingEnabled(false);
        this.annotator.setUserSelectAction(UserSelectAction.EDIT);
        break;
      case 'pan':
      default:
        this.annotator.setDrawingEnabled(false);
        this.annotator.setUserSelectAction(UserSelectAction.NONE);
        this.annotator.cancelSelected();
        break;
    }

    this.scheduleAnnotationDecorationSync();
  }

  private emitAnnotations(): void {
    if (!this.annotator) {
      return;
    }

    this.annotationsChange.emit(structuredClone(this.annotator.getAnnotations()));
  }

  private emitHistoryState(): void {
    this.historyStateChange.emit({
      canUndo: this.annotator?.canUndo() ?? false,
      canRedo: this.annotator?.canRedo() ?? false
    });
  }

  private scheduleAnnotationDecorationSync(): void {
    if (!this.annotator || this.decorationFrame !== null) {
      return;
    }

    this.decorationFrame = window.requestAnimationFrame(() => {
      this.decorationFrame = null;
      this.syncAnnotationDecorations();
    });
  }

  private syncAnnotationDecorations(): void {
    const imageElement = this.imageElement()?.nativeElement;
    if (!imageElement) {
      return;
    }

    imageElement.parentElement
      ?.querySelectorAll<SVGGElement>('.a9s-annotation[data-id]')
      .forEach((group) => {
        const annotationId = group.getAttribute('data-id');
        if (!annotationId || !this.annotator) {
          return;
        }

        const annotation = this.annotator.getAnnotationById(annotationId) as ImageAnnotation | undefined;
        if (!annotation) {
          return;
        }

        const pending = isPendingAnnotation(annotation);
        const selected = this.selectedAnnotationId() === annotationId;
        const color = getAnnotationColor(annotation, this.labels());

        group.toggleAttribute('data-pending', pending);
        group.toggleAttribute('data-selected', selected);
        group.style.setProperty('--annotation-color', color);

        group.querySelectorAll<SVGElement>('.a9s-inner, .a9s-outer').forEach((shape) => {
          shape.style.strokeDasharray = pending ? '8 6' : '';
        });
      });
  }

  private destroyAnnotator(): void {
    if (this.decorationFrame !== null) {
      window.cancelAnimationFrame(this.decorationFrame);
      this.decorationFrame = null;
    }

    this.annotator?.destroy();
    this.annotator = null;
    this.annotatorAssetKey = null;
  }

  private observeShell(shell: HTMLDivElement): void {
    if (this.observedShell === shell) {
      return;
    }

    this.resizeObserver?.disconnect();
    this.observedShell = shell;

    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.syncViewportSize(shell));
      this.resizeObserver.observe(shell);
    }

    this.syncViewportSize(shell);
  }

  private syncViewportSize(shell = this.shellElement()?.nativeElement): void {
    if (!shell) {
      return;
    }

    const rect = shell.getBoundingClientRect();
    const nextWidth = Math.round(rect.width);
    const nextHeight = Math.round(rect.height);
    const current = untracked(this.viewportSize);

    if (current.width === nextWidth && current.height === nextHeight) {
      return;
    }

    this.viewportSize.set({
      width: nextWidth,
      height: nextHeight
    });
  }
}
