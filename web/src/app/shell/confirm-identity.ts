import { Component, computed, DestroyRef, inject, linkedSignal, signal } from '@angular/core';
import { RESEND_AFTER } from '../access/access-flow';
import { Attempt } from '../access/attempt';
import type { AccountDetails } from '../account/account-details';
import { Api } from '../core/api';
import { Confirmation } from '../core/confirmation';
import { Countdown } from '../core/countdown';
import { Passkeys } from '../core/passkeys';
import { SessionStore } from '../core/session';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';

@Component({
  selector: 'nx-confirm-identity',
  imports: [Dialog, Field, Icon, Note, SubmitButton],
  template: `
    @if (ready()) {
      <nx-dialog label="Confirma que eres tú" (closed)="confirmation.finish(false)">
        <h2>Confirma que eres tú</h2>
        @if (confirmation.purpose(); as purpose) {
          <dl class="pairs schedule-facts">
            @for (fact of purpose.facts; track fact.label) {
              <div>
                <dt>{{ fact.label }}</dt>
                <dd>{{ fact.value }}</dd>
              </div>
            }
          </dl>
        }
        @if (withPasskey()) {
          <div class="stack">
            @if (passkeyAttempt.notice(); as notice) {
              <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
            }
            <div class="stack tight">
              <div class="actions">
                <button class="button" type="button" (click)="confirmation.finish(false)">
                  Cancelar
                </button>
                <button
                  nxSubmit
                  class="grow"
                  type="button"
                  busyLabel="Esperando"
                  autofocus
                  [busy]="passkeyAttempt.busy()"
                  [disabled]="passkeyAttempt.locked()"
                  (click)="usePasskey()"
                >
                  <nx-icon name="passkey" [size]="18" />
                  Usar passkey
                </button>
              </div>
              @if (!passkeyAttempt.busy()) {
                <button class="button ghost wide" type="button" (click)="useCode()">
                  <nx-icon name="code" [size]="18" />
                  Usar un código
                </button>
              }
            </div>
          </div>
        } @else {
          <form (submit)="$event.preventDefault(); confirm()">
            @if (attempt.notice() ?? delivery.notice(); as notice) {
              <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
            }
            <nx-field
              label="Código"
              kind="code"
              [focused]="true"
              [(value)]="code"
              [error]="attempt.codeError()"
              [disabled]="attempt.busy()"
            />
            <div class="stack tight">
              <div class="actions">
                <button class="button" type="button" (click)="confirmation.finish(false)">
                  Cancelar
                </button>
                <button
                  nxSubmit
                  class="grow"
                  [busy]="attempt.busy()"
                  [disabled]="attempt.locked() || code().length < 6"
                >
                  {{ confirmation.purpose()?.action ?? 'Confirmar' }}
                </button>
              </div>
              @if (emailAllowed()) {
                <button
                  class="button ghost wide"
                  type="button"
                  [disabled]="resending.running() || delivery.busy()"
                  (click)="sendEmail()"
                >
                  <nx-icon name="mail" [size]="18" />
                  @if (resending.running()) {
                    Reenviar en {{ resending.text() }}
                  } @else {
                    {{ method() === 'email' ? 'Reenviar código' : 'Recibir código por correo' }}
                  }
                </button>
              }
            </div>
          </form>
        }
      </nx-dialog>
    }
  `,
})
export class ConfirmIdentity {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  protected readonly confirmation = inject(Confirmation);
  private readonly passkeys = inject(Passkeys);
  protected readonly attempt = new Attempt();
  protected readonly passkeyAttempt = new Attempt();
  protected readonly delivery = new Attempt();
  protected readonly resending = new Countdown();
  protected readonly code = signal('');
  protected readonly withPasskey = signal(false);
  private readonly account = createLoader(async () => {
    const account = await this.api.get<AccountDetails>('/account');
    this.withPasskey.set(this.passkeys.supported && account.passkeys > 0);
    if (!this.withPasskey() && account.secondFactor === 'email') void this.sendEmail();
    return account;
  });
  protected readonly ready = computed(() => this.account.value() || this.account.failure());
  protected readonly emailAllowed = computed(() =>
    this.account.value()?.confirmationMethods.includes('email'),
  );
  protected readonly method = linkedSignal(() => this.account.value()?.secondFactor ?? 'app');

  constructor() {
    inject(DestroyRef).onDestroy(() => this.passkeys.stopWaiting());
  }

  protected async usePasskey() {
    const confirmed = await this.passkeyAttempt.run(async () => {
      const answer = await this.passkeys.answer('/account/confirmation/passkey/options');
      await this.confirmation.answer({ method: 'passkey', answer });
    });
    if (confirmed || !this.session.current()) this.confirmation.finish(confirmed);
  }

  protected useCode() {
    this.withPasskey.set(false);
    if (this.method() === 'email') void this.sendEmail();
  }

  protected async sendEmail() {
    if (!(await this.delivery.run(() => this.api.post('/account/confirmation/email')))) return;
    this.method.set('email');
    this.attempt.clear();
    this.resending.start(RESEND_AFTER);
  }

  protected async confirm() {
    const confirmed = await this.attempt.run(() =>
      this.confirmation.answer({ method: this.method(), code: this.code() }),
    );
    if (confirmed || !this.session.current()) this.confirmation.finish(confirmed);
  }
}
