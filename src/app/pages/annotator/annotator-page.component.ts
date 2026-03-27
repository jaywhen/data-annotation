import {
  Component,
  ElementRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { LucideAngularModule } from "lucide-angular";
import { map } from "rxjs";
import { toSignal } from "@angular/core/rxjs-interop";
import { AnnotationDemoStore } from "../../services/annotation-demo.store";
import { AnnotoriousStageComponent } from "../../components/annotorious-stage/annotorious-stage.component";
import {
  AnnotationProject,
  AnnotationTool,
  ImageAnnotation,
  LabelDefinition,
} from "../../models/annotation.models";
import {
  getAnnotationColor,
  getAnnotationShapeLabel,
} from "../../shared/annotation-utils";

interface LabelPickerState {
  annotationId: string;
  mode: "pending-create" | "relabel-existing";
  x: number;
  y: number;
}

interface RelabelRequest {
  annotationId: string;
  clientX: number;
  clientY: number;
}

interface PanSession {
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
}

interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
}

@Component({
  selector: "app-annotator-page",
  standalone: true,
  imports: [RouterLink, LucideAngularModule, AnnotoriousStageComponent],
  templateUrl: "./annotator-page.component.html",
  styleUrl: "./annotator-page.component.scss",
})
export class AnnotatorPageComponent {
  private readonly route = inject(ActivatedRoute);
  protected readonly store = inject(AnnotationDemoStore);

  private readonly stageViewport =
    viewChild.required<ElementRef<HTMLDivElement>>("stageViewport");
  private readonly annotoriousStage = viewChild(AnnotoriousStageComponent);
  private readonly routeProjectId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get("projectId"))),
    { initialValue: this.route.snapshot.paramMap.get("projectId") },
  );

  protected readonly labelPicker = signal<LabelPickerState | null>(null);
  private readonly panSession = signal<PanSession | null>(null);
  private readonly lastPointer = signal<{ x: number; y: number } | null>(null);

  protected readonly project = this.store.activeProject;
  protected readonly currentImage = this.store.selectedImage;
  protected readonly images = computed(() => this.project()?.images ?? []);
  protected readonly labels = computed(() => this.project()?.labels ?? []);
  protected readonly progress = computed(() =>
    this.project()
      ? this.store.getProjectProgress(this.project() as AnnotationProject)
      : { annotatedImages: 0, totalImages: 0, totalAnnotations: 0, percent: 0 },
  );
  protected readonly currentImageIndex = computed(() =>
    this.images().findIndex((image) => image.id === this.currentImage()?.id),
  );
  protected readonly panTransformStyle = computed(
    () => `translate(${this.store.pan().x}px, ${this.store.pan().y}px)`,
  );

  protected readonly labelBreakdown = computed(() => {
    const project = this.project();
    const labels = project?.labels ?? [];
    const annotations = this.currentImage()?.annotations ?? [];

    return labels.map((label) => ({
      label,
      count: annotations.filter(
        (annotation) => this.annotationLabelId(annotation) === label.id,
      ).length,
    }));
  });

  protected readonly annotationItems = computed(() =>
    (this.currentImage()?.annotations ?? []).map((annotation, index) => ({
      annotation,
      index: index + 1,
      shape: getAnnotationShapeLabel(annotation),
      label: this.annotationLabel(annotation),
      color: getAnnotationColor(annotation, this.labels()),
    })),
  );

  protected readonly stageHint = computed(() => {
    switch (this.store.currentTool()) {
      case "pan":
        return "拖拽模式用于在放大后平移图片，标注本身不会被修改。";
      case "edit":
        return "编辑模式下点击已有标注可调整几何，也能直接重新指定标签。";
      case "polygon":
        return "多边形工具已接入成熟标注引擎，点击落点后双击完成。";
      case "rectangle":
      default:
        return "矩形框工具会先保留刚画出的框，再弹出标签浮层，避免松手后框消失。";
    }
  });

  constructor() {
    effect(() => {
      const projectId = this.routeProjectId();
      if (projectId) {
        untracked(() => this.store.openProject(projectId));
      }
    }, { allowSignalWrites: true });

    effect(() => {
      this.store.selectedImageId();
      this.labelPicker.set(null);
      this.store.setPendingAnnotation(null);
    }, { allowSignalWrites: true });
  }

  protected selectImage(imageId: string): void {
    this.dismissLabelPicker();
    this.store.selectImage(imageId);
  }

  protected setTool(tool: AnnotationTool): void {
    const currentPicker = this.labelPicker();
    this.store.setTool(tool);

    if (tool === "pan") {
      this.dismissLabelPicker();
      return;
    }

    if (tool !== "edit" && currentPicker?.mode === "relabel-existing") {
      this.closeLabelPicker();
    }
  }

  protected toggleOverlays(): void {
    this.store.toggleOverlays();
  }

  protected focusAnnotation(annotationId: string): void {
    this.setTool("edit");
    this.store.selectAnnotation(annotationId);
    this.annotoriousStage()?.focusAnnotation(annotationId);
  }

  protected deleteSelectedAnnotation(): void {
    this.annotoriousStage()?.deleteSelectedAnnotation();
    this.closeLabelPicker();
    this.store.setPendingAnnotation(null);
  }

  protected undo(): void {
    this.annotoriousStage()?.undo();
  }

  protected redo(): void {
    this.annotoriousStage()?.redo();
  }

  protected confirmLabel(label: LabelDefinition): void {
    const picker = this.labelPicker();
    if (!picker) {
      return;
    }

    if (picker.mode === "pending-create") {
      this.annotoriousStage()?.confirmPendingAnnotation(label);
      this.store.setPendingAnnotation(null);
    } else {
      this.annotoriousStage()?.relabelAnnotation(picker.annotationId, label);
    }

    this.closeLabelPicker();
  }

  protected dismissLabelPicker(): void {
    if (this.labelPicker()?.mode === "pending-create") {
      this.annotoriousStage()?.cancelPendingAnnotation();
      this.store.setPendingAnnotation(null);
    }

    this.closeLabelPicker();
  }

  protected handleStagePointerDown(event: PointerEvent): void {
    this.capturePointer(event.clientX, event.clientY);
    if (event.button !== 0 || this.store.currentTool() !== "pan") {
      return;
    }

    this.panSession.set({
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: this.store.pan().x,
      originY: this.store.pan().y,
    });
  }

  protected handleStageClick(event: MouseEvent): void {
    this.capturePointer(event.clientX, event.clientY);
  }

  protected handleWheel(event: WheelEvent): void {
    event.preventDefault();
    if (event.deltaY < 0) {
      this.store.zoomIn();
    } else {
      this.store.zoomOut();
    }
  }

  protected onAnnotationsChange(annotations: ImageAnnotation[]): void {
    const imageId = this.currentImage()?.id;
    if (!imageId) {
      return;
    }

    this.store.setImageAnnotations(imageId, annotations);
  }

  protected onSelectionChange(annotationId: string | null): void {
    this.store.selectAnnotation(annotationId);

    if (!annotationId && this.labelPicker()?.mode === "relabel-existing") {
      this.closeLabelPicker();
    }
  }

  protected onPendingAnnotationChange(annotationId: string | null): void {
    this.store.setPendingAnnotation(annotationId);

    if (!annotationId && this.labelPicker()?.mode === "pending-create") {
      this.closeLabelPicker();
      return;
    }

    if (!annotationId) {
      return;
    }

    const anchor = this.lastPointer() ?? { x: 32, y: 32 };
    this.labelPicker.set({
      annotationId,
      mode: "pending-create",
      x: anchor.x,
      y: anchor.y,
    });
    this.store.selectAnnotation(annotationId);
  }

  protected onRelabelRequest(request: RelabelRequest): void {
    this.capturePointer(request.clientX, request.clientY);
    const anchor = this.lastPointer() ?? { x: 32, y: 32 };

    this.store.selectAnnotation(request.annotationId);
    this.labelPicker.set({
      annotationId: request.annotationId,
      mode: "relabel-existing",
      x: anchor.x,
      y: anchor.y,
    });
  }

  protected onHistoryStateChange(history: HistoryState): void {
    this.store.setHistoryState(history.canUndo, history.canRedo);
  }

  protected annotationLabel(
    annotation: ImageAnnotation,
  ): LabelDefinition | undefined {
    return this.store.getAnnotationLabel(this.project(), annotation);
  }

  protected annotationLabelId(annotation: ImageAnnotation): string | null {
    return this.annotationLabel(annotation)?.id ?? null;
  }

  @HostListener("window:pointermove", ["$event"])
  protected onWindowPointerMove(event: PointerEvent): void {
    if (!this.panSession()) {
      return;
    }

    const session = this.panSession() as PanSession;
    this.store.setPan({
      x: session.originX + event.clientX - session.startClientX,
      y: session.originY + event.clientY - session.startClientY,
    });
  }

  @HostListener("window:pointerup")
  protected onWindowPointerUp(): void {
    if (this.panSession()) {
      this.panSession.set(null);
    }
  }

  @HostListener("window:keydown", ["$event"])
  protected onWindowKeydown(event: KeyboardEvent): void {
    if (isTypingTarget(event.target)) {
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) {
        this.redo();
      } else {
        this.undo();
      }
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
      event.preventDefault();
      this.redo();
      return;
    }

    switch (event.key.toLowerCase()) {
      case "escape":
        this.dismissLabelPicker();
        this.store.selectAnnotation(null);
        break;
      case "delete":
      case "backspace":
        this.deleteSelectedAnnotation();
        break;
      case "v":
        this.setTool("pan");
        break;
      case "e":
        this.setTool("edit");
        break;
      case "r":
        this.setTool("rectangle");
        break;
      case "p":
        this.setTool("polygon");
        break;
      case "+":
      case "=":
        this.store.zoomIn();
        break;
      case "-":
        this.store.zoomOut();
        break;
      default:
        break;
    }
  }

  private capturePointer(clientX: number, clientY: number): void {
    const host = this.stageViewport()?.nativeElement;
    if (!host) {
      return;
    }

    const rect = host.getBoundingClientRect();
    const maxX = Math.max(18, rect.width - 232);
    const maxY = Math.max(18, rect.height - 208);

    this.lastPointer.set({
      x: clamp(clientX - rect.left + 12, 18, maxX),
      y: clamp(clientY - rect.top + 12, 18, maxY),
    });
  }

  private closeLabelPicker(): void {
    this.labelPicker.set(null);
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
