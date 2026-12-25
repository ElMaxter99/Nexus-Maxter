import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import type { Telegram } from '../telegram/telegram';
import { Field } from '../ui/field';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { Toggle } from '../ui/toggle';
import { PROJECT_NAME_TAKEN } from './new-project';
import type { ProjectDetails } from './project-details';
import { RemoveDialog } from './remove-dialog';

@Component({
  imports: [Field, LoadError, Note, Page, RemoveDialog, RouterLink, SubmitButton, Toggle],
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
          @if (telegram(); as current) {
            @if (current.account) {
              <div class="list conditions in-form">
                <nx-toggle
                  label="Avisos en Telegram"
                  [(checked)]="telegramAlerts"
                  [disabled]="attempt.busy()"
                />
              </div>
            } @else if (current.bot) {
              <div class="list identity-row in-form">
                <span class="lines">Avisos en Telegram</span>
                <a class="button" routerLink="/connections/telegram/connect">Conectar</a>
              </div>
            }
          }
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
  protected readonly telegram = signal<Telegram | undefined>(undefined);
  protected readonly telegramAlerts = signal(true);
  protected readonly taken = signal(false);
  protected readonly asking = signal(false);
  protected readonly attempt = new Attempt();
  protected readonly path = computed(() => `/projects/${this.projectId()}`);
  protected readonly project = createLoader(async () => {
    const [project, telegram] = await Promise.all([
      this.api.get<ProjectDetails>(this.path()),
      this.api.get<Telegram>('/telegram').catch(() => undefined),
    ]);
    this.name.set(project.name);
    this.telegramAlerts.set(project.telegramAlerts ?? true);
    this.telegram.set(telegram);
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
        await this.api.put(this.path(), {
          name: this.name().trim(),
          ...(this.telegram()?.account && { telegramAlerts: this.telegramAlerts() }),
        });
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
