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
  viewChild
} from '@angular/core';
import {
  ImageAnnotator,
  ShapeType,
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

@Component({
  selector: 'app-annotorious-stage',
  standalone: true,
  imports: [LucideAngularModule],
  templateUrl: './annotorious-stage.component.html',
  styleUrl: './annotorious-stage.component.scss'
})
export class AnnotoriousStageComponent {
  readonly image = input.required<DatasetImage>();
  readonly labels = input<LabelDefinition[]>([]);
  readonly selectedAnnotationId = input<string | null>(null);
  readonly tool = input<AnnotationTool>('rectangle');
  readonly overlaysVisible = input(true);

  readonly annotationsChange = output<ImageAnnotation[]>();
  readonly selectionChange = output<string | null>();
  readonly pendingAnnotationChange = output<string | null>();
  readonly historyStateChange = output<HistoryState>();

  protected readonly imageError = signal(false);

  private readonly destroyRef = inject(DestroyRef);
  private readonly imageElement = viewChild<ElementRef<HTMLImageElement>>('imageElement');
  private annotator: ImageAnnotator<ImageAnnotation, ImageAnnotation> | null = null;
  private annotatorImageId: string | null = null;
  private internalSelectionSync = false;
  private decorationFrame: number | null = null;
  private pendingAnnotationId: string | null = null;

  protected readonly hasImageError = computed(() => this.imageError());

  constructor() {
    effect(() => {
      this.image().id;
      this.imageError.set(false);
      this.pendingAnnotationId = null;
      this.destroyAnnotator();
    });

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
    });

    effect(() => {
      const visible = this.overlaysVisible();
      this.annotator?.setVisible(visible);
    });

    effect(() => {
      const tool = this.tool();
      if (this.annotator) {
        this.applyToolMode(tool);
      }
    });

    this.destroyRef.onDestroy(() => this.destroyAnnotator());
  }

  protected handleImageLoad(): void {
    this.imageError.set(false);
    if (this.annotatorImageId === this.image().id) {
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
    this.annotatorImageId = this.image().id;
    this.applyToolMode(this.tool());
    annotator.setVisible(this.overlaysVisible());

    if (this.selectedAnnotationId()) {
      annotator.setSelected(this.selectedAnnotationId()!, this.tool() === 'edit');
    }

    this.emitHistoryState();
    this.scheduleAnnotationDecorationSync();
  }

  private bindLifecycleEvents(annotator: ImageAnnotator<ImageAnnotation, ImageAnnotation>): void {
    annotator.on('createAnnotation', this.onCreateAnnotation);
    annotator.on('updateAnnotation', this.onUpdateAnnotation);
    annotator.on('deleteAnnotation', this.onDeleteAnnotation);
    annotator.on('selectionChanged', this.onSelectionChanged);
  }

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
    this.annotatorImageId = null;
  }
}
