import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Countdown } from '../core/countdown';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { poll } from '../deploy/poll';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { Qr } from '../ui/qr';
import { isConnected, type Telegram } from './telegram';
import { telegramPage } from './telegram-place';

const CHECK_EVERY = 2_000;
const FAILURES_ALLOWED = 2;

type Link = { url: string; secondsLeft: number };

@Component({
  imports: [Icon, LoadError, Note, Page, Qr],
  template: `
    <nx-page heading="Conectar Telegram" [back]="back" form="open">
      @if (telegram.value()?.bot; as bot) {
        @switch (status()) {
          @case ('expired') {
            <nx-note kind="wait">El enlace ha caducado</nx-note>
          }
          @case ('failed') {
            <nx-note kind="bad">{{ failureText() }}</nx-note>
          }
        }
        <div class="telegram-link">
          @if (url(); as text) {
            <span class="telegram-qr wide-only">
              <nx-qr label="Código QR para conectar Telegram" [text]="text" />
            </span>
          }
          <div class="telegram-body">
            <div class="card">
            <div class="identity-row">
              <span class="tile large"><nx-icon name="telegram" [size]="21" /></span>
              <span class="lines">
                <span class="label-main">Nexus</span>
                <span class="label-sub mono">&#64;{{ bot }}</span>
              </span>
            </div>
            @if (url()) {
              <span class="phone-time" role="timer">
                <nx-icon name="clock" [size]="16" />
                <span>Caduca en <span class="digits">{{ countdown.text() }}</span></span>
              </span>
            }
            </div>
            @if (url(); as address) {
              @if (status() === 'waiting') {
                <button class="button" type="button" disabled aria-busy="true">
                  <nx-icon name="spinner" [size]="18" />
                  Esperando a Telegram
                </button>
              }
              <a
                class="button"
                [class.primary]="status() === 'ready'"
                [class.ghost]="status() === 'waiting'"
                [href]="address"
                target="_blank"
                rel="noopener"
                (click)="status.set('waiting')"
              >
                @if (status() === 'ready') {
                  <nx-icon name="external" [size]="18" />
                  Abrir Telegram
                } @else {
                  Abrir otra vez
                }
              </a>
            } @else if (status() === 'preparing') {
              <span class="skeleton control" role="img" aria-label="Preparando el enlace"></span>
            }
          </div>
        </div>
        @if (status() === 'expired' || status() === 'failed') {
          <button class="button primary" type="button" (click)="prepare()">
            {{ status() === 'expired' ? 'Crear otro enlace' : 'Reintentar' }}
          </button>
        }
      } @else if (telegram.failure()) {
        <nx-load-error (retry)="telegram.load()" />
      } @else {
        <span class="skeleton block" aria-busy="true"></span>
      }
    </nx-page>
  `,
})
export class ConnectTelegram {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  private readonly place = telegramPage(inject(SessionStore).current()?.user.role === 'superadmin');
  protected readonly back = this.place.back;
  protected readonly countdown = new Countdown();
  protected readonly status = signal<'preparing' | 'ready' | 'waiting' | 'expired' | 'failed'>(
    'preparing',
  );
  protected readonly url = signal('');
  protected readonly failureText = signal('');
  private failuresInARow = 0;
  private readonly keepChecking = poll(
    () => this.check(),
    () => (this.url() ? CHECK_EVERY : null),
  );
  protected readonly telegram = createLoader(async () => {
    const telegram = await this.api.get<Telegram>('/telegram');
    if (isConnected(telegram)) await this.leave(this.place.path);
    else if (!telegram.bot) await this.leave(this.back.path);
    else void this.prepare();
    return telegram;
  });

  protected async prepare() {
    this.stop('preparing');
    try {
      const link = await this.confirmation.guard(() => this.api.post<Link>('/telegram/link'));
      if (link === cancelled) return void (await this.leave(this.back.path));
      this.failuresInARow = 0;
      this.countdown.start(link.secondsLeft);
      this.url.set(link.url);
      this.status.set('ready');
      this.keepChecking();
    } catch (error) {
      this.fail(error);
    }
  }

  private async check() {
    if (!this.url()) return;
    try {
      const connected = isConnected(await this.api.get<Telegram>('/telegram'));
      this.failuresInARow = 0;
      if (connected) {
        this.stop('preparing');
        this.toasts.show('Telegram conectado');
        await this.leave(this.place.path);
      } else if (!this.countdown.running()) {
        this.stop('expired');
      }
    } catch (error) {
      if (++this.failuresInARow > FAILURES_ALLOWED) this.fail(error);
    }
  }

  private fail(error: unknown) {
    this.failureText.set(problemText(error, 'Telegram'));
    this.stop('failed');
  }

  private stop(status: 'preparing' | 'expired' | 'failed') {
    this.url.set('');
    this.status.set(status);
  }

  private leave(path: string) {
    return this.router.navigateByUrl(path, { replaceUrl: true });
  }
}
