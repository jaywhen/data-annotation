import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./pages/project-home/project-home.component').then(
        (module) => module.ProjectHomeComponent
      ),
    title: '标注项目'
  },
  {
    path: 'projects/new',
    loadComponent: () =>
      import('./pages/project-create/project-create.component').then(
        (module) => module.ProjectCreateComponent
      ),
    title: '创建标注项目'
  },
  {
    path: 'projects/:projectId/annotate',
    loadComponent: () =>
      import('./pages/annotator/annotator-page.component').then(
        (module) => module.AnnotatorPageComponent
      ),
    title: '图像标注工作台'
  },
  {
    path: '**',
    redirectTo: ''
  }
];
