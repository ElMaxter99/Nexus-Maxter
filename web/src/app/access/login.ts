import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Passwords } from '../core/password';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { AccessFlow } from './access-flow';
import { Attempt } from './attempt';
import { Gate } from './gate';

@Component({
  imports: [Field, Gate, Icon, Note, RouterLink, SubmitButton],
  template: `
    <nx-gate heading="Nexus">
      <form (submit)="$event.preventDefault(); signIn()">
        <div class="stack">
          @if (notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <nx-field
            label="Usuario o correo"
            name="username"
            autocomplete="username"
            [(value)]="identifier"
            [disabled]="attempt.busy()"
          />
          <nx-field
            label="Contraseña"
            name="password"
            kind="password"
            autocomplete="current-password"
            [(value)]="password"
            [disabled]="attempt.busy()"
          />
          <button
            nxSubmit
            class="wide"
            busyLabel="Entrando"
            [busy]="attempt.busy()"
            [disabled]="attempt.locked()"
          >
            Entrar
          </button>
          <a class="text-link centered" routerLink="/recover">He olvidado la contraseña</a>
        </div>
      </form>
      <div class="stack while-idle" [attr.inert]="attempt.busy() ? '' : null">
        <span class="divider">o</span>
        <a class="button wide" routerLink="/login/code">
          <nx-icon name="mail" [size]="18" />
          Entrar con un código
        </a>
      </div>
    </nx-gate>
  `,
})
export class Login {
  private readonly api = inject(Api);
  private readonly passwords = inject(Passwords);
  private readonly session = inject(SessionStore);
  protected readonly attempt = new Attempt();
  protected readonly identifier = inject(AccessFlow).identifier;
  protected readonly password = signal('');
  protected readonly notice = computed(
    () =>
      this.attempt.notice() ??
      (this.session.unreachable()
        ? { kind: 'bad' as const, text: problemText(new ApiProblem('offline')) }
        : undefined),
  );

  protected async signIn() {
    const identifier = this.identifier().trim();
    const password = this.password();
    const signedIn = await this.attempt.run(async () => {
      if (!identifier || !password) throw new ApiProblem('invalidCredentials');
      const proof = await this.passwords.prove(identifier, password);
      await this.api.post('/auth/password/login', { identifier, proof });
      await this.session.enter();
    });
    if (!signedIn && !this.session.unreachable()) this.password.set('');
  }
}
