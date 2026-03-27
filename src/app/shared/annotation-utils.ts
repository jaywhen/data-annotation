import { Color } from '@annotorious/core';
import { ShapeType } from '@annotorious/annotorious';
import {
  AnnotationLabelBody,
  ImageAnnotation,
  LabelDefinition
} from '../models/annotation.models';

const FALLBACK_ANNOTATION_COLOR = '#0f766e';
const PENDING_ANNOTATION_COLOR = '#f97316';

export function createTagBody(
  annotationId: string,
  label: LabelDefinition
): AnnotationLabelBody {
  const now = new Date();

  return {
    id: `${annotationId}-label`,
    annotation: annotationId,
    purpose: 'tagging',
    value: label.name,
    labelId: label.id,
    color: label.color,
    created: now,
    updated: now
  };
}

export function getAnnotationTagBody(
  annotation: ImageAnnotation
): AnnotationLabelBody | undefined {
  return annotation.bodies.find((body) => body.purpose === 'tagging');
}

export function getAnnotationLabelId(annotation: ImageAnnotation): string | null {
  return getAnnotationTagBody(annotation)?.labelId ?? null;
}

export function getAnnotationLabelName(annotation: ImageAnnotation): string {
  return getAnnotationTagBody(annotation)?.value ?? '未命名标签';
}

export function getAnnotationColor(
  annotation: ImageAnnotation,
  labels: LabelDefinition[]
): Color {
  const tag = getAnnotationTagBody(annotation);

  if (tag?.color) {
    return tag.color as Color;
  }

  const fallbackLabel = labels.find((label) => label.id === tag?.labelId);
  return (fallbackLabel?.color ??
    (isPendingAnnotation(annotation) ? PENDING_ANNOTATION_COLOR : FALLBACK_ANNOTATION_COLOR)) as Color;
}

export function getAnnotationShapeLabel(annotation: ImageAnnotation): string {
  switch (annotation.target.selector.type) {
    case ShapeType.RECTANGLE:
      return '矩形框';
    case ShapeType.POLYGON:
      return '多边形';
    default:
      return '标注';
  }
}

export function isPendingAnnotation(annotation: ImageAnnotation): boolean {
  return annotation.properties?.status === 'pending' || !getAnnotationTagBody(annotation);
}

export function withReadyStatus(annotation: ImageAnnotation): ImageAnnotation {
  return {
    ...annotation,
    properties: {
      ...(annotation.properties ?? {}),
      status: 'ready'
    }
  };
}

export function withPendingStatus(annotation: ImageAnnotation): ImageAnnotation {
  return {
    ...annotation,
    properties: {
      ...(annotation.properties ?? {}),
      status: 'pending'
    }
  };
}

export function toRgba(color: string, alpha: number): Color {
  const hex = color.replace('#', '');
  const expanded =
    hex.length === 3
      ? hex
          .split('')
          .map((part) => `${part}${part}`)
          .join('')
      : hex;

  const red = Number.parseInt(expanded.slice(0, 2), 16);
  const green = Number.parseInt(expanded.slice(2, 4), 16);
  const blue = Number.parseInt(expanded.slice(4, 6), 16);

  return `rgba(${red}, ${green}, ${blue}, ${alpha})` as Color;
}
