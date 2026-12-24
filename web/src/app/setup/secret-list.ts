import { Component, inject, input, output, signal } from '@angular/core';
import { Attempt } from '../access/attempt';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { EnvironmentTag } from '../ui/environment-tag';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { providerText } from './provider-text';
import type { Secret } from './setup';

@Component({
  selector: 'nx-secret-list',
  imports: [Badge, Dialog, EnvironmentTag, Field, Icon, Note, SubmitButton],
  template: `
    @if (secrets().length) {
      <ul class="list">
        @for (secret of secrets(); track secret.name + secret.environment) {
          <li class="row short">
            <span class="lines file-name mono">{{ secret.name }}</span>
            @if (secret.environment; as environment) {
              <nx-environment-tag [name]="environment" />
            }
            @if (secret.saved) {
              <nx-badge kind="ok">Guardado</nx-badge>
            } @else {
              <button
                class="button"
                type="button"
                [attr.aria-label]="'Añadir ' + secret.name"
                (click)="open(secret)"
              >
                Añadir
              </button>
            }
          </li>
        }
      </ul>
    } @else {
      <div class="empty boxed">
        <span class="emblem accent"><nx-icon name="lock" [size]="32" /></span>
        <h3>Sin secretos</h3>
      </div>
    }
    @if (!confirmation.open() && editing(); as secret) {
      <nx-dialog [label]="secret.name" (closed)="close()">
        <form (submit)="$event.preventDefault(); save(secret)">
          <div class="card-head">
            <h2 class="file-name mono">{{ secret.name }}</h2>
            @if (secret.environment; as environment) {
              <nx-environment-tag [name]="environment" />
            }
          </div>
          @if (failure(); as failure) {
            <nx-note kind="bad">{{ failure }}</nx-note>
          }
          <nx-field
            label="Valor"
            kind="password"
            autocomplete="off"
            [focused]="true"
            [(value)]="value"
            [disabled]="attempt.busy()"
          />
          <div class="actions">
            <button class="button" type="button" [disabled]="attempt.busy()" (click)="close()">
              Cancelar
            </button>
            <button
              class="grow"
              nxSubmit
              busyLabel="Guardando"
              [busy]="attempt.busy()"
              [disabled]="!value()"
            >
              <nx-icon name="lock" [size]="18" />
              Guardar
            </button>
          </div>
        </form>
      </nx-dialog>
    }
  `,
})
export class SecretList {
  private readonly api = inject(Api);
  protected readonly confirmation = inject(Confirmation);
  readonly repository = input.required<string>();
  readonly secrets = input.required<Secret[]>();
  readonly saved = output<string>();
  protected readonly editing = signal<Secret | undefined>(undefined);
  protected readonly value = signal('');
  protected readonly attempt = new Attempt();
  protected readonly failure = signal<string | undefined>(undefined);

  protected open(secret: Secret) {
    this.value.set('');
    this.failure.set(undefined);
    this.editing.set(secret);
  }

  protected close() {
    if (this.attempt.busy()) return;
    this.value.set('');
    this.editing.set(undefined);
  }

  protected async save({ name }: Secret) {
    const repository = this.repository();
    this.failure.set(undefined);
    let confirmed = true;
    const stored = await this.attempt.run(async () => {
      try {
        const [{ seal }, { keyId, key }] = await Promise.all([
          import('./seal'),
          this.api.post<{ keyId: string; key: string }>('/setup/secrets/key', { repository }),
        ]);
        const encryptedValue = seal(this.value(), key);
        const outcome = await this.confirmation.guard(() =>
          this.api.put('/setup/secrets', { repository, name, keyId, encryptedValue }),
        );
        confirmed = outcome !== cancelled;
      } catch (error) {
        this.failure.set(providerText(error));
        throw error;
      }
    });
    if (!stored || !confirmed) return;
    this.saved.emit(name);
    this.close();
  }
}
