import { Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { LucideAngularModule } from 'lucide-angular';
import { startWith } from 'rxjs';
import { AnnotationDemoStore } from '../../services/annotation-demo.store';

@Component({
  selector: 'app-project-create',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, LucideAngularModule],
  templateUrl: './project-create.component.html',
  styleUrl: './project-create.component.scss'
})
export class ProjectCreateComponent {
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly router = inject(Router);
  private readonly store = inject(AnnotationDemoStore);

  protected readonly submitted = signal(false);

  protected readonly projectForm = this.fb.group({
    name: this.fb.control('宠物头部检测集', [
      Validators.required,
      Validators.minLength(2),
      Validators.maxLength(30)
    ]),
    description: this.fb.control(
      '用于验证图像标注工作台流程的 demo 数据集，适合先跑通标签定义、矩形框与多边形操作。'
    ),
    labels: this.fb.array([
      this.createLabelGroup('猫咪', '#ff5a5f'),
      this.createLabelGroup('眼睛', '#4f46e5'),
      this.createLabelGroup('耳朵', '#4338ca')
    ])
  });

  protected readonly formValue = toSignal(
    this.projectForm.valueChanges.pipe(startWith(this.projectForm.getRawValue())),
    { initialValue: this.projectForm.getRawValue() }
  );

  protected readonly previewLabels = computed(() =>
    (this.formValue().labels ?? [])
      .map((label, index) => ({
        id: `preview-${index}`,
        name: (label.name ?? '').trim(),
        color: label.color ?? '#0d9488'
      }))
      .filter((label) => label.name.length > 0)
  );

  protected readonly previewSummary = computed(() => ({
    name: (this.formValue().name ?? '').trim(),
    description: (this.formValue().description ?? '').trim()
  }));

  protected get labelGroups() {
    return this.projectForm.controls.labels;
  }

  protected addLabel(): void {
    this.labelGroups.push(this.createLabelGroup(`标注物 ${this.labelGroups.length + 1}`, '#0d9488'));
  }

  protected removeLabel(index: number): void {
    if (this.labelGroups.length === 1) {
      return;
    }

    this.labelGroups.removeAt(index);
  }

  protected submit(): void {
    this.submitted.set(true);
    this.projectForm.markAllAsTouched();

    if (this.projectForm.invalid) {
      return;
    }

    const rawValue = this.projectForm.getRawValue();
    const labels = rawValue.labels.filter((label) => label.name.trim().length > 0);
    if (labels.length === 0) {
      return;
    }

    const project = this.store.createProject({
      name: rawValue.name,
      description: rawValue.description,
      labels
    });

    void this.router.navigate(['/projects', project.id, 'annotate']);
  }

  private createLabelGroup(name = '', color = '#0d9488') {
    return this.fb.group({
      name: this.fb.control(name, [Validators.required, Validators.maxLength(18)]),
      color: this.fb.control(color, Validators.required)
    });
  }
}
