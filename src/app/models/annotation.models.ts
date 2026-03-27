import { AnnotationBody } from '@annotorious/core';
import { ImageAnnotation as AnnotoriousImageAnnotation } from '@annotorious/annotorious';

export type AnnotationTool = 'pan' | 'edit' | 'rectangle' | 'polygon';

export interface LabelDefinition {
  id: string;
  name: string;
  color: string;
}

export interface AnnotationLabelBody extends AnnotationBody {
  purpose: 'tagging';
  value: string;
  labelId?: string;
  color?: string;
}

export interface AnnotationProperties {
  status?: 'pending' | 'ready';
  [key: string]: unknown;
}

export interface ImageAnnotation extends AnnotoriousImageAnnotation {
  bodies: AnnotationLabelBody[];
  properties?: AnnotationProperties;
}

export interface DatasetImage {
  id: string;
  name: string;
  src: string;
  width: number;
  height: number;
  annotations: ImageAnnotation[];
}

export interface AnnotationProject {
  id: string;
  name: string;
  description: string;
  labels: LabelDefinition[];
  images: DatasetImage[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectInput {
  name: string;
  description: string;
  labels: Array<Pick<LabelDefinition, 'name' | 'color'>>;
}
