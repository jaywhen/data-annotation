import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AnnotationDemoStore } from '../../services/annotation-demo.store';

@Component({
  selector: 'app-project-home',
  standalone: true,
  imports: [RouterLink, LucideAngularModule],
  templateUrl: './project-home.component.html',
  styleUrl: './project-home.component.scss'
})
export class ProjectHomeComponent {
  private readonly router = inject(Router);
  protected readonly store = inject(AnnotationDemoStore);

  protected readonly projectRows = computed(() =>
    this.store
      .projects()
      .map((project) => {
        const progress = this.store.getProjectProgress(project);

        return {
          project,
          progress,
          updatedAt: formatDateTime(project.updatedAt),
          statusText:
            progress.percent === 100 ? '已完成' : progress.percent > 0 ? '进行中' : '待启动',
          statusClass:
            progress.percent === 100
              ? 'status-pill status-pill--success'
              : progress.percent > 0
                ? 'status-pill'
                : 'status-pill status-pill--warning'
        };
      })
      .sort((left, right) => right.project.updatedAt.localeCompare(left.project.updatedAt))
  );

  protected readonly overview = computed(() => {
    const rows = this.projectRows();

    return rows.reduce(
      (summary, row) => ({
        projects: summary.projects + 1,
        images: summary.images + row.progress.totalImages,
        annotations: summary.annotations + row.progress.totalAnnotations,
        active:
          summary.active + (row.progress.percent > 0 && row.progress.percent < 100 ? 1 : 0)
      }),
      { projects: 0, images: 0, annotations: 0, active: 0 }
    );
  });

  protected openProject(projectId: string): void {
    this.store.openProject(projectId);
    void this.router.navigate(['/projects', projectId, 'annotate']);
  }

  protected continueLatestProject(): void {
    const latestProject = this.projectRows()[0]?.project;
    if (!latestProject) {
      return;
    }

    this.openProject(latestProject.id);
  }
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}
