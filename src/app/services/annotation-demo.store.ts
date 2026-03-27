import { Injectable, computed, effect, signal } from '@angular/core';
import {
  AnnotationProject,
  AnnotationTool,
  CreateProjectInput,
  ImageAnnotation,
  LabelDefinition
} from '../models/annotation.models';
import {
  createProjectEntity,
  createSeedProjects
} from '../data/mock-dataset';
import { getAnnotationLabelId } from '../shared/annotation-utils';

interface CanvasPan {
  x: number;
  y: number;
}

interface ProjectProgress {
  annotatedImages: number;
  totalImages: number;
  totalAnnotations: number;
  percent: number;
}

const STORAGE_KEY = 'labeling-demo-projects-v2';

@Injectable({ providedIn: 'root' })
export class AnnotationDemoStore {
  readonly projects = signal<AnnotationProject[]>(this.loadProjects());
  readonly activeProjectId = signal<string | null>(null);
  readonly selectedImageId = signal<string | null>(null);
  readonly selectedAnnotationId = signal<string | null>(null);
  readonly pendingAnnotationId = signal<string | null>(null);
  readonly currentTool = signal<AnnotationTool>('rectangle');
  readonly overlaysVisible = signal(true);
  readonly zoom = signal(1);
  readonly pan = signal<CanvasPan>({ x: 0, y: 0 });
  readonly canUndo = signal(false);
  readonly canRedo = signal(false);

  readonly activeProject = computed(
    () => this.projects().find((project) => project.id === this.activeProjectId()) ?? null
  );

  readonly selectedImage = computed(
    () =>
      this.activeProject()?.images.find((image) => image.id === this.selectedImageId()) ?? null
  );

  readonly selectedAnnotation = computed(
    () =>
      this.selectedImage()?.annotations.find(
        (annotation) => annotation.id === this.selectedAnnotationId()
      ) ?? null
  );

  constructor() {
    const firstProjectId = this.projects()[0]?.id ?? null;
    if (firstProjectId) {
      this.openProject(firstProjectId);
    }

    effect(() => {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.projects()));
      }
    });
  }

  createProject(input: CreateProjectInput): AnnotationProject {
    const project = createProjectEntity(input);
    this.projects.update((projects) => [project, ...projects]);
    this.openProject(project.id);
    return project;
  }

  openProject(projectId: string, imageId?: string | null): void {
    const project = this.projects().find((entry) => entry.id === projectId);
    if (!project) {
      return;
    }

    this.activeProjectId.set(project.id);
    this.selectedImageId.set(imageId ?? project.images[0]?.id ?? null);
    this.selectedAnnotationId.set(null);
    this.pendingAnnotationId.set(null);
    this.currentTool.set('rectangle');
    this.overlaysVisible.set(true);
    this.zoom.set(1);
    this.pan.set({ x: 0, y: 0 });
    this.canUndo.set(false);
    this.canRedo.set(false);
  }

  selectImage(imageId: string): void {
    this.selectedImageId.set(imageId);
    this.selectedAnnotationId.set(null);
    this.pendingAnnotationId.set(null);
    this.zoom.set(1);
    this.pan.set({ x: 0, y: 0 });
    this.canUndo.set(false);
    this.canRedo.set(false);
  }

  setTool(tool: AnnotationTool): void {
    this.currentTool.set(tool);
  }

  selectAnnotation(annotationId: string | null): void {
    this.selectedAnnotationId.set(annotationId);
  }

  setPendingAnnotation(annotationId: string | null): void {
    this.pendingAnnotationId.set(annotationId);
  }

  toggleOverlays(): void {
    this.overlaysVisible.update((visible) => !visible);
  }

  zoomIn(): void {
    this.setZoom(this.zoom() + 0.2);
  }

  zoomOut(): void {
    this.setZoom(this.zoom() - 0.2);
  }

  setZoom(nextZoom: number): void {
    this.zoom.set(clamp(nextZoom, 0.8, 2.8));
  }

  setPan(nextPan: CanvasPan): void {
    this.pan.set(nextPan);
  }

  resetViewport(): void {
    this.zoom.set(1);
    this.pan.set({ x: 0, y: 0 });
  }

  setHistoryState(canUndo: boolean, canRedo: boolean): void {
    this.canUndo.set(canUndo);
    this.canRedo.set(canRedo);
  }

  setImageAnnotations(imageId: string, annotations: ImageAnnotation[]): void {
    this.commitProjectMutation((project) => {
      const image = project.images.find((entry) => entry.id === imageId);
      if (!image) {
        return;
      }

      image.annotations = annotations;
    });

    this.rebindSelections();
  }

  upsertAnnotation(imageId: string, annotation: ImageAnnotation): void {
    this.commitProjectMutation((project) => {
      const image = project.images.find((entry) => entry.id === imageId);
      if (!image) {
        return;
      }

      const nextAnnotations = [...image.annotations];
      const index = nextAnnotations.findIndex((entry) => entry.id === annotation.id);

      if (index >= 0) {
        nextAnnotations[index] = annotation;
      } else {
        nextAnnotations.push(annotation);
      }

      image.annotations = nextAnnotations;
    });

    this.rebindSelections();
  }

  removeAnnotation(imageId: string, annotationId: string): void {
    this.commitProjectMutation((project) => {
      const image = project.images.find((entry) => entry.id === imageId);
      if (!image) {
        return;
      }

      image.annotations = image.annotations.filter((annotation) => annotation.id !== annotationId);
    });

    if (this.selectedAnnotationId() === annotationId) {
      this.selectedAnnotationId.set(null);
    }

    if (this.pendingAnnotationId() === annotationId) {
      this.pendingAnnotationId.set(null);
    }
  }

  getProjectProgress(project: AnnotationProject): ProjectProgress {
    const totalImages = project.images.length;
    const annotatedImages = project.images.filter((image) => image.annotations.length > 0).length;
    const totalAnnotations = project.images.reduce(
      (count, image) => count + image.annotations.length,
      0
    );

    return {
      annotatedImages,
      totalImages,
      totalAnnotations,
      percent: totalImages > 0 ? Math.round((annotatedImages / totalImages) * 100) : 0
    };
  }

  getLabel(project: AnnotationProject | null, labelId: string): LabelDefinition | undefined {
    return project?.labels.find((label) => label.id === labelId);
  }

  getAnnotationLabel(project: AnnotationProject | null, annotation: ImageAnnotation): LabelDefinition | undefined {
    const labelId = getAnnotationLabelId(annotation);
    return labelId ? this.getLabel(project, labelId) : undefined;
  }

  private commitProjectMutation(mutator: (project: AnnotationProject) => void): void {
    const activeProjectId = this.activeProjectId();
    if (!activeProjectId) {
      return;
    }

    const nextProjects = structuredClone(this.projects());
    const targetProject = nextProjects.find((project) => project.id === activeProjectId);
    if (!targetProject) {
      return;
    }

    mutator(targetProject);
    targetProject.updatedAt = new Date().toISOString();
    this.projects.set(nextProjects);
  }

  private loadProjects(): AnnotationProject[] {
    if (typeof localStorage === 'undefined') {
      return createSeedProjects();
    }

    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createSeedProjects();
    }

    try {
      const parsed = JSON.parse(raw) as AnnotationProject[];
      return parsed.length > 0 ? parsed : createSeedProjects();
    } catch {
      return createSeedProjects();
    }
  }

  private rebindSelections(): void {
    const project = this.activeProject();
    const image = this.selectedImage();
    if (!project || !image) {
      this.selectedAnnotationId.set(null);
      this.pendingAnnotationId.set(null);
      return;
    }

    const selected = image.annotations.find(
      (annotation) => annotation.id === this.selectedAnnotationId()
    );
    if (!selected) {
      this.selectedAnnotationId.set(null);
    }

    const pending = image.annotations.find(
      (annotation) => annotation.id === this.pendingAnnotationId()
    );
    if (!pending) {
      this.pendingAnnotationId.set(null);
    }
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
