import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { type AppSecret, Authenticator } from '../access/authenticator';
import { RecoveryCodes } from '../access/recovery-codes';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { focusPage } from '../core/focus';
import { groupPage } from '../settings/groups';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';

@Component({
  imports: [Authenticator, LoadError, Note, Page, RecoveryCodes, SubmitButton],
  template: `
    @if (recoveryCodes(); as codes) {
      <nx-page heading="Códigos de recuperación" [form]="true" [task]="true">
        <nx-recovery-codes [codes]="codes" />
        <button foot class="button primary" type="button" (click)="finish()">
          Los he guardado
        </button>
      </nx-page>
    } @else {
      <form (submit)="$event.preventDefault(); activate()">
        <nx-page heading="App de autenticación" [back]="back" [form]="true" [task]="true">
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
        </nx-page>
      </form>
    }
  `,
})
export class ChangeApp {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly router = inject(Router);
  protected readonly back = groupPage('security');
  protected readonly code = signal('');
  protected readonly attempt = new Attempt();
  protected readonly recoveryCodes = signal<string[] | undefined>(undefined);
  protected readonly app = createLoader(async () => {
    const secret = await this.confirmation.guard(() =>
      this.api.post<AppSecret>('/account/second-factor/app'),
    );
    if (secret !== cancelled) return secret;
    await this.router.navigateByUrl(this.back.path);
    return undefined;
  });

  protected activate() {
    return this.attempt.run(async () => {
      const result = await this.confirmation.guard(() =>
        this.api.post<{ recoveryCodes: string[] }>('/account/second-factor/app/activate', {
          code: this.code(),
        }),
      );
      if (result === cancelled) return;
      this.recoveryCodes.set(result.recoveryCodes);
      focusPage();
    });
  }

  protected finish() {
    return this.router.navigateByUrl(this.back.path);
  }
}
