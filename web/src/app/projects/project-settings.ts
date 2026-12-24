import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { PROJECT_NAME_TAKEN } from './new-project';
import type { ProjectDetails } from './project-details';
import { RemoveDialog } from './remove-dialog';

@Component({
  imports: [Field, LoadError, Note, Page, RemoveDialog, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page heading="Ajustes del proyecto" [back]="back()" [form]="true" [task]="true">
        @if (project.value()) {
          @if (attempt.notice(); as notice) {
            @if (!taken()) {
              <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
            }
          }
          <nx-field
            label="Nombre"
            [value]="name()"
            (valueChange)="rename($event)"
            [error]="taken() ? nameTaken : undefined"
            [disabled]="attempt.busy()"
          />
          <button class="button ghost phone-only" type="button" (click)="asking.set(true)">
            Quitar proyecto
          </button>
        } @else if (project.failure()) {
          <nx-load-error (retry)="project.load()" />
        } @else {
          <span class="skeleton control" aria-busy="true"></span>
        }
        @if (project.value()) {
          <ng-container foot>
            <button
              nxSubmit
              busyLabel="Guardando"
              [busy]="attempt.busy()"
              [disabled]="!name().trim() || taken()"
            >
              Guardar
            </button>
            <button class="button ghost wide-only" type="button" (click)="asking.set(true)">
              Quitar proyecto
            </button>
          </ng-container>
        }
      </nx-page>
    </form>
    @if (asking()) {
      <nx-remove-dialog
        [name]="project.value()?.name ?? ''"
        [consequence]="consequence()"
        [path]="path()"
        (removed)="leave()"
        (closed)="asking.set(false)"
      />
    }
  `,
})
export class ProjectSettings {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  readonly projectId = input.required<string>();
  protected readonly nameTaken = PROJECT_NAME_TAKEN;
  protected readonly name = signal('');
  protected readonly taken = signal(false);
  protected readonly asking = signal(false);
  protected readonly attempt = new Attempt();
  protected readonly path = computed(() => `/projects/${this.projectId()}`);
  protected readonly project = createLoader(async () => {
    const project = await this.api.get<ProjectDetails>(this.path());
    this.name.set(project.name);
    return project;
  });
  protected readonly back = computed(() => ({
    path: this.path(),
    label: this.project.value()?.name ?? 'Proyecto',
  }));
  protected readonly consequence = computed(() => {
    const count = this.project.value()?.components.length ?? 0;
    const components = count
      ? `${count === 1 ? 'su componente' : `sus ${count} componentes`} y `
      : '';
    return `Se quita de Nexus con ${components}su historial. GitHub, Vercel, Render y npm siguen igual.`;
  });

  protected rename(name: string) {
    this.name.set(name);
    this.taken.set(false);
  }

  protected save() {
    return this.attempt.run(async () => {
      try {
        await this.api.put(this.path(), { name: this.name().trim() });
      } catch (error) {
        this.taken.set(error instanceof ApiProblem && error.code === 'nameTaken');
        throw error;
      }
      this.toasts.show('Proyecto guardado');
      await this.router.navigateByUrl(this.path());
    });
  }

  protected leave() {
    this.toasts.show(`${this.project.value()?.name} quitado`);
    return this.router.navigateByUrl('/projects');
  }
}
