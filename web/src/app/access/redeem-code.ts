import { Component, computed, inject, input, type OnInit, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import { Countdown } from '../core/countdown';
import { SessionStore } from '../core/session';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { AccessFlow, CODE_LIFETIME, RESEND_AFTER } from './access-flow';
import { Attempt } from './attempt';
import { Gate } from './gate';
import { type CodePurpose, codePaths } from './purpose';

@Component({
  imports: [Field, Gate, Icon, Note, SubmitButton],
  template: `
    @if (expired()) {
      <nx-gate icon="clock" tone="wait" heading="El código ha caducado" back="/login">
        @if (delivery.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        <button
          class="button primary wide"
          type="button"
          [disabled]="delivery.busy() || delivery.locked()"
          (click)="resend()"
        >
          <nx-icon name="mail" [size]="18" />
          Enviar otro código
        </button>
      </nx-gate>
    } @else {
      <nx-gate icon="mail" heading="Mira tu correo" [detail]="identifier()" [back]="paths().requestPage">
        <form (submit)="$event.preventDefault(); redeem()">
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
            <button
              nxSubmit
              class="wide"
              [busy]="attempt.busy()"
              [disabled]="attempt.locked() || code().length < 6"
            >
              {{ purpose() === 'access' ? 'Entrar' : 'Continuar' }}
            </button>
            <button
              class="button wide"
              type="button"
              [disabled]="resending.running() || delivery.busy() || attempt.busy()"
              (click)="resend()"
            >
              {{ resending.running() ? 'Reenviar en ' + resending.text() : 'Reenviar código' }}
            </button>
          </div>
        </form>
      </nx-gate>
    }
  `,
})
export class RedeemCode implements OnInit {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(SessionStore);
  private readonly flow = inject(AccessFlow);
  private readonly lifetime = new Countdown();

  readonly purpose = input.required<CodePurpose>();
  readonly user = input<string>();

  protected readonly paths = computed(() => codePaths[this.purpose()]);
  protected readonly identifier = this.flow.identifier;
  protected readonly code = signal('');
  protected readonly attempt = new Attempt();
  protected readonly delivery = new Attempt();
  protected readonly resending = new Countdown();
  protected readonly expired = computed(
    () => this.flow.requestedAt() !== null && !this.lifetime.running() && !this.attempt.busy(),
  );

  ngOnInit() {
    const invited = this.user();
    if (invited) {
      this.flow.identifier.set(invited);
      this.flow.requestedAt.set(null);
    } else if (!this.identifier()) {
      void this.router.navigateByUrl(this.paths().requestPage);
    }
    this.startCountdowns();
  }

  protected async redeem() {
    await this.attempt.run(async () => {
      await this.api.post(this.paths().redeem, {
        identifier: this.identifier(),
        code: this.code(),
      });
      await this.session.enter();
    });
  }

  protected async resend() {
    const identifier = this.identifier();
    if (!(await this.delivery.run(() => this.api.post(this.paths().request, { identifier }))))
      return;
    this.attempt.clear();
    this.flow.codeRequested(identifier);
    this.startCountdowns();
  }

  private startCountdowns() {
    const elapsed = this.flow.secondsSinceRequest();
    if (elapsed === null) return;
    this.resending.start(RESEND_AFTER - elapsed);
    this.lifetime.start(CODE_LIFETIME - elapsed);
  }
}
