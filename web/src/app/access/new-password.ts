import { Component, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Passwords } from '../core/password';
import { SessionStore } from '../core/session';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { Attempt } from './attempt';
import { Gate } from './gate';
import { PasswordFields } from './password-fields';

@Component({
  imports: [Gate, Note, PasswordFields, RouterLink, SubmitButton],
  template: `
    @if (saved()) {
      <nx-gate icon="check" tone="ok" heading="Contraseña cambiada">
        <a class="button primary wide" routerLink="/login">Entrar</a>
      </nx-gate>
    } @else {
      <nx-gate icon="lock" heading="Contraseña nueva">
        <form (submit)="$event.preventDefault(); save()">
          @if (attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <nx-password-fields
            [username]="username"
            [(password)]="password"
            [disabled]="attempt.busy()"
          />
          <button
            nxSubmit
            class="wide"
            busyLabel="Guardando"
            [busy]="attempt.busy()"
            [disabled]="!fields()?.ready()"
          >
            Guardar
          </button>
        </form>
      </nx-gate>
    }
  `,
})
export class NewPassword {
  private readonly api = inject(Api);
  private readonly passwords = inject(Passwords);
  private readonly session = inject(SessionStore);
  protected readonly fields = viewChild(PasswordFields);
  protected readonly username = this.session.current()?.user.username ?? '';
  protected readonly password = signal('');
  protected readonly saved = signal(false);
  protected readonly attempt = new Attempt();

  protected async save() {
    const saved = await this.attempt.run(async () =>
      this.api.put('/auth/password', await this.passwords.create(this.password())),
    );
    if (!saved) return;
    this.session.clear();
    this.saved.set(true);
  }
}
