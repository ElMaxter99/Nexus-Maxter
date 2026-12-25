import { Component, inject, input, output, signal } from '@angular/core';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { displayName } from '../core/text';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { closeTheirSessions, type UserDetails } from './user-details';

@Component({
  selector: 'nx-mail-password',
  imports: [Dialog, Icon, Note, SubmitButton],
  template: `
    <nx-dialog label="Enviar correo" (closed)="dismiss()">
      <form (submit)="$event.preventDefault(); send()">
        <h2>
          ¿Enviar a {{ displayName(user().username) }} un código para cambiar la contraseña?
        </h2>
        @if (failed()) {
          <nx-note kind="bad" icon="close">No se ha podido enviar</nx-note>
        }
        <div>
          <p class="plain-line">
            <nx-icon name="mail" />
            {{ user().email }}
          </p>
          @if (sessions()) {
            <label class="plain-line check-row">
              <input
                #box
                type="checkbox"
                [checked]="closing()"
                [disabled]="busy()"
                (change)="closing.set(box.checked)"
              />
              {{ closeTheirSessions(sessions()) }}
            </label>
          }
        </div>
        <div class="stack tight">
          <div class="actions">
            <button class="button" type="button" [disabled]="busy()" (click)="dismiss()">
              Cancelar
            </button>
            <button nxSubmit class="grow" busyLabel="Enviando" [busy]="busy()">
              <nx-icon [name]="failed() ? 'retry' : 'mail'" [size]="18" />
              {{ failed() ? 'Reintentar' : 'Enviar' }}
            </button>
          </div>
          @if (failed()) {
            <button class="button ghost wide" type="button" (click)="generate.emit()">
              <nx-icon name="key" [size]="18" />
              Generar contraseña
            </button>
          }
        </div>
      </form>
    </nx-dialog>
  `,
})
export class MailPassword {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  protected readonly displayName = displayName;
  protected readonly closeTheirSessions = closeTheirSessions;

  readonly user = input.required<UserDetails>();
  readonly sessions = input.required<number>();
  readonly dismissed = output<void>();
  readonly generate = output<void>();
  readonly sent = output<{ user: UserDetails; closed: boolean }>();

  protected readonly closing = signal(false);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);

  protected async send() {
    if (this.busy()) return;
    const closed = this.closing();
    this.busy.set(true);
    this.failed.set(false);
    try {
      const user = await this.confirmation.guard(() =>
        this.api.post<UserDetails>(`/admin/users/${this.user().id}/password/mail`, {
          closeSessions: closed,
        }),
      );
      if (user !== cancelled) this.sent.emit({ user, closed });
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  protected dismiss() {
    if (!this.busy()) this.dismissed.emit();
  }
}
