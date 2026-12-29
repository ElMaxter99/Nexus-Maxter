import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { CopyButton } from '../ui/copy-button';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';

const TOKENS = 'https://www.npmjs.com/settings/~/tokens';

@Component({
  imports: [CopyButton, Field, Icon, Note, Page, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page [heading]="'Clave de ' + account()" [back]="back()" form="open" [task]="true">
        @if (attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        <h2>En npm</h2>
        <ul class="list publisher">
          @for (setting of settings(); track setting.label) {
            <li>
              <span class="lines">
                <span class="label-sub">{{ setting.label }}</span>
                <span class="mono">{{ setting.value }}</span>
              </span>
              @if (setting.copied) {
                <nx-copy-button
                  [compact]="true"
                  [label]="'Copiar ' + setting.label.toLowerCase()"
                  [text]="setting.value"
                />
              }
            </li>
          }
        </ul>
        <a class="button inline-action" [href]="tokens" target="_blank" rel="noopener">
          <nx-icon name="external" [size]="18" />
          Crear en npm
        </a>
        <nx-field
          label="Clave"
          kind="password"
          [mono]="true"
          [(value)]="key"
          [error]="rejection()"
          [disabled]="attempt.busy()"
        />
        <button nxSubmit foot [busy]="attempt.busy()" [disabled]="!key().trim()">Guardar</button>
      </nx-page>
    </form>
  `,
})
export class NpmKey {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  readonly account = input.required<string>();
  readonly library = input<string>();
  readonly publication = input<string>();
  protected readonly tokens = TOKENS;
  protected readonly key = signal('');
  protected readonly rejection = signal<string | undefined>(undefined);
  protected readonly attempt = new Attempt();
  protected readonly back = computed(() => {
    const library = this.library();
    const publication = this.publication();
    if (!library) return { path: '/connections/npm', label: 'npm' };
    const path = publication ? `publications/${publication}` : 'publish';
    return { path: `/libraries/${library}/${path}`, label: 'Publicar' };
  });
  protected readonly settings = computed(() => [
    { label: 'Nombre', value: 'Nexus', copied: true },
    { label: 'Paquetes', value: `@${this.account()}`, copied: true },
    { label: 'Permiso', value: 'Read and write (stage only)', copied: false },
    { label: 'Caducidad', value: '90 días', copied: false },
  ]);

  protected async save() {
    const key = this.key().trim();
    if (!key) return;
    this.rejection.set(undefined);
    let saved = false;
    await this.attempt.run(async () => {
      try {
        const outcome = await this.confirmation.guard(() =>
          this.api.put(`/connections/npm/${encodeURIComponent(this.account())}/key`, { key }),
        );
        saved = outcome !== cancelled;
      } catch (error) {
        if (!isRejected(error)) throw error;
        this.rejection.set('npm no acepta esta clave');
      }
    }, 'npm');
    if (!saved) return;
    this.toasts.show('Clave guardada');
    await this.router.navigateByUrl(this.back().path);
  }
}

const isRejected = (error: unknown) =>
  error instanceof ApiProblem &&
  error.code === 'providerRejected' &&
  error.details.reason === 'credentials';
