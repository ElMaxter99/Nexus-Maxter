import { Component, computed, effect, inject, input, model, output, signal } from '@angular/core';
import { Attempt } from '../access/attempt';
import { Api } from '../core/api';
import { Countdown } from '../core/countdown';
import type { EnvironmentName } from '../projects/project-details';
import { CopyButton } from '../ui/copy-button';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { SubmitButton } from '../ui/submit-button';
import { type Link, newOrder, type System, writeOrder } from './link';
import { LinkCamera } from './link-camera';

export type Way = 'scan' | 'order' | 'camera' | 'code';

/** How a server and Nexus find each other. */
@Component({
  selector: 'nx-connect-start',
  imports: [CopyButton, Icon, LinkCamera, Note, Segments, SubmitButton],
  template: `
    @switch (way()) {
      @case ('camera') {
        <nx-link-camera (found)="linked.emit($event)" (typed)="way.set('code')" (closed)="way.set('scan')" />
      }
      @case ('code') {
        <form class="stack" (submit)="$event.preventDefault(); find()">
          @if (attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <div class="field">
            <label for="server-code">Código de la terminal</label>
            <input
              id="server-code"
              class="input mono server-code"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              maxlength="9"
              placeholder="XXXX-XXXX"
              [value]="code()"
              [attr.aria-invalid]="attempt.codeError() ? true : null"
              [attr.aria-describedby]="attempt.codeError() ? 'server-code-error' : null"
              (input)="type($any($event.target))"
            />
            @if (attempt.codeError(); as error) {
              <span id="server-code-error" class="field-error" role="alert">
                {{ error }}
              </span>
            }
          </div>
          <div class="connect-actions">
            <button nxSubmit [busy]="attempt.busy()" [disabled]="code().length < 9 || attempt.locked()">Continuar</button>
            <button class="button" type="button" (click)="way.set('camera')">
              <nx-icon name="qr" [size]="18" />
              Escanear QR
            </button>
          </div>
        </form>
      }
      @default {
        <nx-segments label="Forma de conectar" [options]="ways" [value]="way() === 'order' ? 'order' : 'scan'" (valueChange)="choose($event)" />
        @if (way() === 'scan') {
          <strong class="muted small-label">En la carpeta de la app</strong>
          <div class="terminal mono" role="group" aria-label="Orden" tabindex="0">nexus-config link</div>
          <div class="connect-actions phone-only">
            <button class="button primary" type="button" (click)="way.set('camera')">
              <nx-icon name="qr" [size]="18" />
              Escanear QR
            </button>
            <button class="button" type="button" (click)="way.set('code')">Escribir código</button>
          </div>
          <div class="connect-actions wide-only">
            <button class="button primary" type="button" (click)="way.set('code')">Escribir código</button>
            <button class="button" type="button" (click)="way.set('camera')">
              <nx-icon name="qr" [size]="18" />
              Usar la cámara
            </button>
          </div>
        } @else {
          <nx-segments label="Sistema" [options]="systems" [(value)]="system" />
          @if (order(); as text) {
            <div class="terminal mono" role="group" aria-label="Orden" tabindex="0">{{ text }}</div>
            <div class="connect-actions">
              <nx-copy-button label="Copiar orden" [primary]="true" [text]="text" />
              @if (canShare) {
                <button class="button phone-only" type="button" (click)="share(text)">
                  <nx-icon name="share" [size]="18" />
                  Compartir
                </button>
              }
            </div>
            <div class="waiting-server" role="status">
              <nx-icon name="spinner" [size]="18" [weight]="2.25" />
              <strong class="lines">Esperando al servidor</strong>
              <span class="mono" aria-hidden="true">{{ countdown.text() }}</span>
            </div>
          } @else if (attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">
              {{ notice.text }}
              <button action class="button" type="button" (click)="create()">Reintentar</button>
            </nx-note>
          } @else {
            <span class="skeleton half-block" aria-busy="true"></span>
          }
        }
      }
    }
  `,
})
export class ConnectStart {
  private readonly api = inject(Api);
  readonly componentId = input.required<string>();
  readonly environment = input.required<EnvironmentName>();
  readonly repository = input.required<string>();
  readonly isNew = input.required<boolean>();
  /** The order that is waiting to be pasted. */
  readonly link = input<Link>();
  readonly secret = input<string | null>();
  readonly way = model.required<Way>();
  readonly linked = output<{ id: string; key: string | null }>();
  readonly restarted = output<void>();

  protected readonly attempt = new Attempt();
  protected readonly countdown = new Countdown();
  protected readonly system = signal<System>('linux');
  protected readonly code = signal('');
  protected readonly canShare = 'share' in navigator;
  protected readonly ways = [
    { value: 'scan' as const, label: 'Escanear QR' },
    { value: 'order' as const, label: 'Pegar orden' },
  ];
  protected readonly systems = [
    { value: 'linux' as const, label: 'Linux' },
    { value: 'windows' as const, label: 'Windows' },
  ];
  protected readonly order = computed(() => {
    const path = this.link()?.place?.path;
    const code = this.secret();
    if (!path || !code) return undefined;
    const origin = this.isNew() ? location.origin : undefined;
    return writeOrder({ code, path, repository: this.repository(), system: this.system(), origin });
  });

  constructor() {
    effect(() => {
      const link = this.link();
      if (link) this.countdown.start(link.secondsLeft);
    });
  }

  protected choose(way: 'scan' | 'order') {
    this.way.set(way);
    if (way === 'scan') this.restarted.emit();
    else if (!this.order()) void this.create();
  }

  protected create() {
    return this.attempt.run(async () => {
      const { code, lookup } = newOrder();
      const place = { componentId: this.componentId(), environment: this.environment() };
      const { id } = await this.api.post<{ id: string }>('/links/orders', { ...place, lookup });
      this.linked.emit({ id, key: code });
    }, 'GitHub');
  }

  protected type(input: HTMLInputElement) {
    const letters = input.value
      .toUpperCase()
      .replaceAll(/[^0-9A-Z]/g, '')
      .slice(0, 8);
    input.value = letters.length > 4 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : letters;
    this.code.set(input.value);
    this.attempt.clear();
  }

  protected find() {
    return this.attempt.run(async () => {
      const { id } = await this.api.post<{ id: string }>('/links/find', { code: this.code() });
      this.linked.emit({ id, key: null });
    });
  }

  protected share(text: string) {
    navigator.share({ text }).catch(() => undefined);
  }
}
