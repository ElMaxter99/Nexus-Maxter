import {
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { Countdown } from '../core/countdown';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { poll } from '../deploy/poll';
import { Icon } from '../ui/icon';
import { Qr } from '../ui/qr';
import { approvalLink } from './access-link';

type Access = { code: string; secret: string; secondsLeft: number };
type Answer =
  | { status: 'waiting'; secondsLeft: number }
  | { status: 'scanned'; secondsLeft: number; phone?: string; number: string | null }
  | { status: 'approved' | 'mismatched' | 'rejected' };
type Progress = Answer | { status: 'preparing' | 'expired' | 'failed' };

const CHECK_EVERY = 2_000;
const FAILURES_ALLOWED = 2;

@Component({
  selector: 'nx-phone-panel',
  imports: [Icon, Qr],
  template: `
    <section class="phone-panel" aria-labelledby="phone-panel-title">
      <h2 #title id="phone-panel-title" tabindex="-1">Entrar con el móvil</h2>
      <div class="phone-square">
        @switch (progress().status) {
          @case ('preparing') {
            <span class="skeleton"></span>
          }
          @case ('scanned') {
            @if (scanned()?.number; as number) {
              <span class="phone-number">{{ number }}</span>
            } @else {
              <span class="emblem accent"><nx-icon name="phone" [size]="32" /></span>
              <strong>{{ scanned()?.phone ?? 'Móvil' }}</strong>
            }
          }
          @case ('approved') {
            <span class="emblem ok"><nx-icon name="check" [size]="32" /></span>
            <strong>Aprobado</strong>
          }
          @case ('mismatched') {
            <span class="emblem bad"><nx-icon name="close" [size]="32" /></span>
          }
          @case ('rejected') {
            <span class="emblem bad"><nx-icon name="close" [size]="32" /></span>
          }
          @case ('failed') {
            <span class="emblem bad"><nx-icon name="warning" [size]="32" /></span>
          }
          @default {
            <nx-qr
              label="Código QR para entrar con el móvil"
              [class.faded]="progress().status === 'expired'"
              [text]="link()"
            />
            @if (progress().status === 'expired') {
              <span class="emblem plain phone-expired"><nx-icon name="clock" [size]="28" /></span>
            }
          }
        }
      </div>
      <div class="phone-line" [class.bad-text]="lineRole() === 'alert'" [attr.role]="lineRole()">
        @switch (progress().status) {
          @case ('preparing') {
            <span class="skeleton text" role="img" aria-label="Preparando el QR"></span>
          }
          @case ('waiting') {
            <span class="phone-time">
              <nx-icon name="clock" [size]="16" />
              <span>Caduca en <span class="digits">{{ countdown.text() }}</span></span>
            </span>
          }
          @case ('scanned') {
            <nx-icon name="spinner" [size]="18" />
            {{ scanned()?.number ? 'Escríbelo en tu móvil' : 'Aprueba en tu móvil' }}
          }
          @case ('approved') {
            <nx-icon name="spinner" [size]="18" />
            Entrando
          }
          @case ('mismatched') {
            El número no coincide
          }
          @case ('rejected') {
            Entrada rechazada
          }
          @case ('expired') {
            QR caducado
          }
          @case ('failed') {
            {{ failureText() }}
          }
        }
      </div>
      <div class="phone-action">
        @switch (progress().status) {
          @case ('scanned') {
            <button class="button ghost" type="button" (click)="renew()">Cancelar</button>
          }
          @case ('failed') {
            <button class="button" type="button" [disabled]="lock.running()" (click)="renew()">
              <nx-icon name="retry" [size]="18" />
              Reintentar
            </button>
          }
          @case ('mismatched') {
            <button class="button" type="button" (click)="renew()">
              <nx-icon name="retry" [size]="18" />
              Otro QR
            </button>
          }
          @case ('rejected') {
            <button class="button" type="button" (click)="renew()">
              <nx-icon name="retry" [size]="18" />
              Otro QR
            </button>
          }
          @case ('expired') {
            <button class="button" type="button" (click)="renew()">
              <nx-icon name="retry" [size]="18" />
              Otro QR
            </button>
          }
        }
      </div>
    </section>
  `,
})
export class PhonePanel {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');
  protected readonly countdown = new Countdown();
  protected readonly lock = new Countdown();
  protected readonly progress = signal<Progress>({ status: 'preparing' });
  protected readonly scanned = computed(() => {
    const progress = this.progress();
    return progress.status === 'scanned' ? progress : undefined;
  });
  protected readonly lineRole = computed(() => {
    const { status } = this.progress();
    if (status === 'waiting') return 'timer';
    return ['mismatched', 'rejected', 'failed'].includes(status) ? 'alert' : 'status';
  });
  protected readonly failureText = computed(() =>
    this.lock.running()
      ? `Demasiados intentos. Espera ${this.lock.text()}`
      : problemText(this.failure()),
  );
  protected readonly link = computed(() => approvalLink(this.code()));
  private readonly code = signal('');
  private readonly failure = signal<unknown>(undefined);
  private secret: string | null = null;
  private failuresInARow = 0;
  private approved = false;
  private destroyed = false;
  private readonly keepChecking = poll(
    () => this.check(),
    () => (this.isOpen() ? CHECK_EVERY : null),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.cancel();
    });
    void this.start();
  }

  protected renew() {
    this.title().nativeElement.focus({ preventScroll: true });
    this.cancel();
    if (this.approved) void this.enter();
    else void this.start();
  }

  private async start() {
    this.progress.set({ status: 'preparing' });
    try {
      const { code, secret, secondsLeft } = await this.api.post<Access>('/auth/phone');
      this.secret = secret;
      if (this.destroyed) return this.cancel();
      this.failuresInARow = 0;
      this.code.set(code);
      this.advance({ status: 'waiting', secondsLeft });
      this.keepChecking();
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'tooManyAttempts')
        this.lock.start(error.details.retryAfterSeconds ?? 60);
      this.fail(error);
    }
  }

  private async check() {
    const { secret } = this;
    if (!secret) return;
    try {
      const answer = await this.api.post<Answer>('/auth/phone/status', { secret });
      if (this.destroyed) return;
      if (answer.status === 'approved') return void this.enter();
      if (secret !== this.secret) return;
      this.failuresInARow = 0;
      this.advance(answer);
    } catch (error) {
      if (this.destroyed || secret !== this.secret) return;
      if (error instanceof ApiProblem && error.code === 'accessRequestExpired')
        this.progress.set({ status: 'expired' });
      else if (++this.failuresInARow > FAILURES_ALLOWED) this.fail(error);
    }
  }

  private advance(answer: Answer) {
    if ('secondsLeft' in answer) this.countdown.start(answer.secondsLeft);
    this.progress.set(answer);
  }

  private async enter() {
    this.approved = true;
    this.secret = null;
    this.progress.set({ status: 'approved' });
    try {
      await this.session.enter();
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown) {
    this.failure.set(error);
    this.progress.set({ status: 'failed' });
  }

  private cancel() {
    const { secret } = this;
    this.secret = null;
    if (secret) void this.api.post('/auth/phone/cancel', { secret }).catch(() => undefined);
  }

  private isOpen() {
    return ['waiting', 'scanned'].includes(this.progress().status);
  }
}
