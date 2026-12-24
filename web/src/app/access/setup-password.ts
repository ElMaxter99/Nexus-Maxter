import { Component, inject, signal, viewChild } from '@angular/core';
import { Api } from '../core/api';
import { Passwords } from '../core/password';
import { SessionStore } from '../core/session';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { Attempt } from './attempt';
import { PasswordFields } from './password-fields';
import { SetupPage } from './setup-page';

@Component({
  imports: [Note, PasswordFields, SetupPage, SubmitButton],
  template: `
    <main>
      <form class="setup" (submit)="$event.preventDefault(); save()">
        <nx-setup-page heading="Define tu contraseña" [step]="1">
          @if (attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <nx-password-fields
            [username]="username"
            [(password)]="password"
            [disabled]="attempt.busy()"
          />
          <button
            foot
            nxSubmit
            busyLabel="Guardando"
            [busy]="attempt.busy()"
            [disabled]="!fields().ready()"
          >
            Siguiente
          </button>
        </nx-setup-page>
      </form>
    </main>
  `,
})
export class SetupPassword {
  private readonly api = inject(Api);
  private readonly passwords = inject(Passwords);
  private readonly session = inject(SessionStore);
  protected readonly fields = viewChild.required(PasswordFields);
  protected readonly username = this.session.current()?.user.username ?? '';
  protected readonly password = signal('');
  protected readonly attempt = new Attempt();

  protected save() {
    return this.attempt.run(async () => {
      await this.api.put('/auth/password', await this.passwords.create(this.password()));
      await this.session.enter();
    });
  }
}
