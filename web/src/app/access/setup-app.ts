import { Component, inject, signal } from '@angular/core';
import { Api } from '../core/api';
import { focusPage } from '../core/focus';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { Attempt } from './attempt';
import { type AppSecret, Authenticator } from './authenticator';
import { RecoveryCodes } from './recovery-codes';
import { SetupPage } from './setup-page';

@Component({
  imports: [Authenticator, LoadError, Note, RecoveryCodes, SetupPage, SubmitButton],
  template: `
    <main>
      @if (recoveryCodes(); as codes) {
        <div class="setup">
          <nx-setup-page heading="Códigos de recuperación" [step]="2">
            <nx-recovery-codes [codes]="codes" />
            <button foot class="button primary" type="button" (click)="finish()">
              Los he guardado
            </button>
          </nx-setup-page>
        </div>
      } @else {
        <form class="setup" (submit)="$event.preventDefault(); activate()">
          <nx-setup-page heading="App de autenticación" [step]="2">
            @if (attempt.notice(); as notice) {
              <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
            }
            @if (app.failure()) {
              <nx-load-error (retry)="app.load()" />
            } @else {
              <nx-authenticator
                [secret]="app.value()"
                [(code)]="code"
                [error]="attempt.codeError()"
                [busy]="attempt.busy()"
              />
            }
            <button
              foot
              nxSubmit
              [busy]="attempt.busy()"
              [disabled]="!app.value() || code().length < 6"
            >
              Activar
            </button>
          </nx-setup-page>
        </form>
      }
    </main>
  `,
})
export class SetupApp {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);
  protected readonly app = createLoader(() => this.api.post<AppSecret>('/auth/setup/app'));
  protected readonly code = signal('');
  protected readonly attempt = new Attempt();
  protected readonly recoveryCodes = signal<string[] | undefined>(undefined);

  protected activate() {
    return this.attempt.run(async () => {
      const { recoveryCodes } = await this.api.post<{ recoveryCodes: string[] }>(
        '/auth/setup/app/activate',
        { code: this.code() },
      );
      this.recoveryCodes.set(recoveryCodes);
      focusPage();
    });
  }

  protected finish() {
    return this.session.enter().catch((error) => this.toasts.show(problemText(error), 'bad'));
  }
}
