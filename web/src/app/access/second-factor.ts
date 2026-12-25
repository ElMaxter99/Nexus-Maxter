import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { Api } from '../core/api';
import { Countdown } from '../core/countdown';
import { type FactorMethod, SessionStore } from '../core/session';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { RESEND_AFTER } from './access-flow';
import { Attempt } from './attempt';
import { Gate } from './gate';

const looks = {
  app: { icon: 'shield', heading: 'Segundo factor' },
  email: { icon: 'mail', heading: 'Segundo factor' },
  recovery: { icon: 'key', heading: 'Código de recuperación' },
} as const;

@Component({
  imports: [Field, Gate, Icon, Note, SubmitButton],
  template: `
    <nx-gate
      [icon]="look().icon"
      [heading]="look().heading"
      [detail]="detail()"
      [back]="method() === preferred() ? '/login' : undefined"
      [stepped]="method() !== preferred()"
      (stepBack)="use(preferred())"
    >
      <form (submit)="$event.preventDefault(); check()">
        @if (attempt.notice() ?? delivery.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        @if (method() === 'recovery') {
          <nx-field
            label="Código"
            [mono]="true"
            [(value)]="code"
            [error]="attempt.codeError()"
            [disabled]="attempt.busy()"
          />
        } @else {
          <nx-field
            label="Código"
            kind="code"
            [focused]="true"
            [(value)]="code"
            [error]="attempt.codeError()"
            [disabled]="attempt.busy()"
          />
        }
        <div class="stack tight">
          <button
            nxSubmit
            class="wide"
            [busy]="attempt.busy()"
            [disabled]="attempt.locked() || code().length < (method() === 'recovery' ? 8 : 6)"
          >
            Entrar
          </button>
          @if (method() === 'email') {
            <button
              class="button wide"
              type="button"
              [disabled]="resending.running() || delivery.busy()"
              (click)="sendEmail()"
            >
              {{ resending.running() ? 'Reenviar en ' + resending.text() : 'Reenviar código' }}
            </button>
          } @else if (method() === 'app' && allows('email')) {
            <button class="button wide while-idle" type="button" [attr.inert]="attempt.busy() ? '' : null" (click)="use('email')">
              <nx-icon name="mail" [size]="18" />
              Recibir código por correo
            </button>
          }
          @if (method() === 'app' && allows('recovery')) {
            <button class="button ghost wide while-idle" type="button" [attr.inert]="attempt.busy() ? '' : null" (click)="use('recovery')">
              Usar código de recuperación
            </button>
          }
        </div>
      </form>
    </nx-gate>
  `,
})
export class SecondFactor {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  protected readonly attempt = new Attempt();
  protected readonly delivery = new Attempt();
  protected readonly resending = new Countdown();
  protected readonly code = signal('');
  protected readonly preferred = computed<FactorMethod>(
    () => this.session.current()?.methods?.[0] ?? 'app',
  );
  protected readonly method = linkedSignal<FactorMethod>(() => this.preferred());
  protected readonly look = computed(() => looks[this.method()]);
  protected readonly detail = computed(() => {
    if (this.method() === 'app') return 'App de autenticación';
    return this.method() === 'email'
      ? (this.session.current()?.user.email ?? undefined)
      : undefined;
  });

  constructor() {
    if (this.method() === 'email') void this.sendEmail();
  }

  protected allows(method: FactorMethod) {
    return this.session.current()?.methods?.includes(method) ?? false;
  }

  protected use(method: FactorMethod) {
    this.method.set(method);
    this.code.set('');
    this.attempt.clear();
    if (method === 'email' && !this.resending.running()) void this.sendEmail();
  }

  protected async sendEmail() {
    const sent = await this.delivery.run(() => this.api.post('/auth/second-factor/email'));
    if (sent) this.resending.start(RESEND_AFTER);
  }

  protected async check() {
    await this.attempt.run(async () => {
      await this.api.post('/auth/second-factor', { method: this.method(), code: this.code() });
      await this.session.enter();
    });
  }
}
