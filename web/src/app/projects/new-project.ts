import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';

export const PROJECT_NAME_TAKEN = 'Ya existe un proyecto con ese nombre';

@Component({
  imports: [Field, Note, Page, RouterLink, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); create()">
      <nx-page heading="Nuevo proyecto" [back]="back" [form]="true" [task]="true">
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
          [focused]="true"
        />
        <ng-container foot>
          <a class="button wide-only" routerLink="/projects">Cancelar</a>
          <button
            nxSubmit
            busyLabel="Creando"
            [busy]="attempt.busy()"
            [disabled]="!name().trim() || taken()"
          >
            Crear
          </button>
        </ng-container>
      </nx-page>
    </form>
  `,
})
export class NewProject {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  protected readonly back = { path: '/projects', label: 'Proyectos' };
  protected readonly nameTaken = PROJECT_NAME_TAKEN;
  protected readonly name = signal('');
  protected readonly taken = signal(false);
  protected readonly attempt = new Attempt();

  protected rename(name: string) {
    this.name.set(name);
    this.taken.set(false);
  }

  protected create() {
    return this.attempt.run(async () => {
      try {
        const { id } = await this.api.post<{ id: string }>('/projects', {
          name: this.name().trim(),
        });
        await this.router.navigate(['/projects', id]);
      } catch (error) {
        this.taken.set(error instanceof ApiProblem && error.code === 'nameTaken');
        throw error;
      }
    });
  }
}
