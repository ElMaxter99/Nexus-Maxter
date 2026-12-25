import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Passwords } from '../core/password';
import { temporaryPassword } from '../core/temporary-password';
import { displayName, problemText, relativeTime } from '../core/text';
import { CopyButton } from '../ui/copy-button';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { closeTheirSessions, type UserDetails } from './user-details';

@Component({
  selector: 'nx-generate-password',
  imports: [CopyButton, Dialog, Icon, Note, SubmitButton],
  template: `
    <nx-dialog [label]="heading()" (closed)="dismiss()">
      <h2>{{ heading() }}</h2>
      @if (created(); as password) {
        <p class="password-shown">{{ password }}</p>
        <nx-note kind="wait" icon="warning">Solo se muestra ahora</nx-note>
        @if (expiry(); as text) {
          <p class="plain-line">
            <nx-icon name="clock" />
            {{ text }}
          </p>
        }
        <div class="actions">
          <button class="button" type="button" (click)="dismissed.emit()">Hecho</button>
          <nx-copy-button class="grow" [text]="password" [primary]="true" />
        </div>
      } @else {
        <form (submit)="$event.preventDefault(); generate()">
          @if (problem(); as text) {
            <nx-note kind="bad">{{ text }}</nx-note>
          }
          <div>
            <label class="plain-line check-row">
              <input
                #change
                type="checkbox"
                [checked]="mustChange()"
                [disabled]="busy()"
                (change)="mustChange.set(change.checked)"
              />
              Cambiar al próximo acceso
            </label>
            @if (sessions()) {
              <label class="plain-line check-row">
                <input
                  #close
                  type="checkbox"
                  [checked]="closing()"
                  [disabled]="busy()"
                  (change)="closing.set(close.checked)"
                />
                {{ closeTheirSessions(sessions()) }}
              </label>
            }
          </div>
          <div class="actions">
            <button class="button" type="button" [disabled]="busy()" (click)="dismiss()">
              Cancelar
            </button>
            <button nxSubmit class="grow" busyLabel="Generando" [busy]="busy()">
              <nx-icon name="key" [size]="18" />
              Generar
            </button>
          </div>
        </form>
      }
    </nx-dialog>
  `,
})
export class GeneratePassword {
  private readonly api = inject(Api);
  private readonly passwords = inject(Passwords);
  private readonly confirmation = inject(Confirmation);
  protected readonly closeTheirSessions = closeTheirSessions;

  readonly user = input.required<UserDetails>();
  readonly sessions = input.required<number>();
  readonly dismissed = output<void>();
  readonly generated = output<{ user: UserDetails; closed: boolean }>();

  protected readonly mustChange = signal(true);
  protected readonly closing = signal(true);
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | undefined>(undefined);
  protected readonly created = signal<string | undefined>(undefined);
  protected readonly heading = computed(() => {
    const name = displayName(this.user().username);
    if (this.created()) return `Contraseña de ${name}`;
    return this.user().password
      ? `¿Generar otra contraseña para ${name}?`
      : `¿Generar una contraseña para ${name}?`;
  });
  protected readonly expiry = computed(() => {
    const expiresAt = this.user().password?.expiresAt;
    return expiresAt && `Caduca ${relativeTime(expiresAt)}`;
  });

  protected async generate() {
    if (this.busy()) return;
    const closeSessions = this.closing();
    const text = temporaryPassword();
    this.busy.set(true);
    this.problem.set(undefined);
    try {
      const password = await this.passwords.create(text);
      const user = await this.confirmation.guard(() =>
        this.api.put<UserDetails>(`/admin/users/${this.user().id}/password`, {
          password,
          mustChange: this.mustChange(),
          closeSessions,
        }),
      );
      if (user === cancelled) return;
      this.created.set(text);
      this.generated.emit({ user, closed: closeSessions });
    } catch (error) {
      this.problem.set(problemText(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected dismiss() {
    if (!this.busy()) this.dismissed.emit();
  }
}
