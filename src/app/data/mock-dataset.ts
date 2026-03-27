import {
  AnnotationProject,
  CreateProjectInput,
  DatasetImage,
  LabelDefinition
} from '../models/annotation.models';

interface ImageAssetSpec {
  fileName: string;
  name: string;
  width: number;
  height: number;
}

const IMAGE_ASSETS: ImageAssetSpec[] = [
  {
    fileName: 'cat1.jpeg',
    name: '图片 01',
    width: 886,
    height: 1329
  },
  {
    fileName: 'cat2.jpg',
    name: '图片 02',
    width: 3000,
    height: 2000
  },
  {
    fileName: 'cat3.jpg',
    name: '图片 03',
    width: 2136,
    height: 2848
  },
  {
    fileName: 'cat.png',
    name: '图片 04',
    width: 745,
    height: 491
  }
];

const DEFAULT_LABELS: Array<{ name: string; color: string }> = [
  { name: '猫咪', color: '#ef4444' },
  { name: '眼睛', color: '#4f46e5' },
  { name: '耳朵', color: '#0f766e' }
];

export function createSeedProjects(): AnnotationProject[] {
  return [
    createProjectEntity({
      name: '宠物头像标注演示',
      description: '基于 4 张真实图片的轻量标注 demo，用来演示矩形与多边形工作流。',
      labels: DEFAULT_LABELS
    })
  ];
}

export function createProjectEntity(input: CreateProjectInput): AnnotationProject {
  const now = new Date().toISOString();
  const labels = normalizeLabels(input.labels);

  return {
    id: createId('project'),
    name: input.name.trim(),
    description: input.description.trim(),
    labels,
    images: createAssetImages(),
    createdAt: now,
    updatedAt: now
  };
}

function normalizeLabels(
  labels: Array<Pick<LabelDefinition, 'name' | 'color'>>
): LabelDefinition[] {
  return labels
    .map((label) => ({
      id: createId('label'),
      name: label.name.trim(),
      color: label.color
    }))
    .filter((label) => label.name.length > 0);
}

function createAssetImages(): DatasetImage[] {
  return IMAGE_ASSETS.map((asset) => ({
    id: createId('image'),
    name: asset.name,
    src: `assets/image/${asset.fileName}`,
    width: asset.width,
    height: asset.height,
    annotations: []
  }));
}

function createId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}-${Date.now().toString(36)}`;
}
