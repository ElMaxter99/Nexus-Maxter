import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { type BackLink, Page } from '../shell/page';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { expiryOf } from './expiry';
import { FirstSteps } from './first-steps';
import { goTo } from './go-to';
import { type Connection, isProvider, providers } from './providers';

export type Outcome = 'cancelled' | 'expired' | 'failed';

@Component({
  imports: [Field, Icon, LoadError, Note, Page, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); connect()">
      <nx-page [heading]="replacing() ? 'Cambiar token' : 'Conectar ' + info().name" [back]="back()" [form]="withSecret() || provider() === 'npm' || 'open'" [task]="true">
        @if (attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        } @else if (outcomeText()) {
          <nx-note kind="bad">{{ outcomeText() }}</nx-note>
        }
        @if (withSecret()) {
          <nx-field
            [label]="info().secret?.label ?? ''"
            kind="password"
            [(value)]="secret"
            [error]="fieldError()"
            [disabled]="attempt.busy()"
          />
          <a class="button ghost" [href]="info().secret?.url" target="_blank" rel="noopener">
            <nx-icon name="external" [size]="18" />
            {{ info().secret?.create }}
          </a>
        } @else if (provider() === 'npm') {
          <nx-field
            label="Organización o usuario"
            [(value)]="account"
            [error]="fieldError()"
            [disabled]="attempt.busy()"
          />
        } @else if (configured.value() === false) {
          <div class="empty">
            <span class="emblem wait"><nx-icon [name]="info().icon" [size]="32" /></span>
            <div>
              <h2>{{ info().name }} sin activar</h2>
              <p class="muted">Lo activa el superadmin</p>
            </div>
            @if (info().secret) {
              <button class="button ghost" type="button" (click)="usingToken.set(true)">
                Usar un token
              </button>
            }
          </div>
        } @else if (configured.failure()) {
          <nx-load-error (retry)="configured.load()" />
        } @else if (configured.value()) {
          <div class="card">
            <div class="identity-row">
              <span class="tile large"><nx-icon [name]="info().icon" [size]="21" /></span>
              <span class="lines">
                <span class="label-main">{{ info().name }}</span>
                <span class="label-sub">Permisos</span>
              </span>
            </div>
            <ul class="checks">
              @for (permission of info().permissions; track permission) {
                <li>
                  <span class="dot ok"><nx-icon name="check" [size]="15" [weight]="2.25" /></span>
                  {{ permission }}
                </li>
              }
            </ul>
          </div>
        } @else {
          <span class="skeleton block" aria-busy="true"></span>
        }
        <ng-container foot>
          @if (withSecret() || provider() === 'npm') {
            <button
              nxSubmit
              [busyLabel]="replacing() ? 'Guardando' : 'Conectando'"
              [busy]="attempt.busy()"
              [disabled]="!(withSecret() ? secret() : account()).trim()"
            >
              {{ replacing() ? 'Guardar' : 'Conectar' }}
            </button>
          } @else if (configured.value()) {
            <div class="stacked">
              <button nxSubmit busyLabel="Conectando" [busy]="attempt.busy()">
                <nx-icon name="external" [size]="18" />
                Continuar con {{ info().name }}
              </button>
              @if (info().secret) {
                <button
                  class="button ghost"
                  type="button"
                  [disabled]="attempt.busy()"
                  (click)="usingToken.set(true)"
                >
                  Usar un token
                </button>
              }
            </div>
          }
        </ng-container>
      </nx-page>
    </form>
  `,
})
export class Connect {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly goTo = inject(goTo);
  private readonly confirmation = inject(Confirmation);
  readonly provider = input.required<string>();
  readonly outcome = input<Outcome>();
  readonly replacing = input(false);
  private readonly home = inject(FirstSteps).home;
  protected readonly back = computed(() =>
    this.replacing()
      ? { path: `/connections/${this.provider()}`, label: this.info().name }
      : this.home,
  );
  protected readonly info = computed(() => {
    const provider = this.provider();
    return providers[isProvider(provider) ? provider : 'github'];
  });
  protected readonly usingToken = signal(false);
  protected readonly withSecret = computed(
    () => this.provider() === 'render' || this.replacing() || this.usingToken(),
  );
  protected readonly secret = signal('');
  protected readonly account = signal('');
  protected readonly fieldError = signal<string | undefined>(undefined);
  protected readonly attempt = new Attempt();
  protected readonly configured = createLoader(async () => {
    const all = await this.api.get<Connection[]>('/connections');
    const found = all.find(({ provider }) => provider === this.provider());
    if (!found) await this.router.navigateByUrl('/settings', { replaceUrl: true });
    return found?.integrationConfigured ?? true;
  });
  protected readonly outcomeText = computed(() => {
    const { name } = this.info();
    const texts = {
      cancelled: `Conexión cancelada en ${name}`,
      expired: 'La conexión ha caducado',
      failed: `${name} no responde`,
    };
    return this.outcome() && !this.usingToken() ? texts[this.outcome() ?? 'failed'] : undefined;
  });

  protected connect() {
    this.fieldError.set(undefined);
    if (this.withSecret() || this.provider() === 'npm') return this.save();
    return this.attempt.run(async () => {
      const authorization = await this.confirmation.guard(() =>
        this.api.post<{ url: string }>(`/connections/${this.provider()}/authorization`),
      );
      if (authorization !== cancelled) this.goTo(authorization.url);
    }, this.info().name);
  }

  private async save() {
    let confirmed = true;
    let expiry: ReturnType<typeof expiryOf>;
    const connected = await this.attempt.run(async () => {
      try {
        const outcome = await this.confirmation.guard(() =>
          this.withSecret()
            ? this.api.put<{ expiresAt?: string | null }>(this.info().secret?.path ?? '', {
                token: this.secret().trim(),
              })
            : this.api.put<{ expiresAt?: null }>('/connections/npm', {
                account: this.account().trim(),
              }),
        );
        if (outcome === cancelled) confirmed = false;
        else expiry = expiryOf(outcome);
      } catch (error) {
        const text = this.rejection(error);
        if (!text) throw error;
        this.fieldError.set(text);
      }
    }, this.info().name);
    if (!connected || !confirmed || this.fieldError()) return;
    if (this.replacing()) this.toasts.show('Token guardado', 'ok', undefined, expiry?.left);
    else this.toasts.show(`${this.info().name} conectado`);
    const { path, query }: BackLink = this.back();
    await this.router.navigate([path], { queryParams: query });
  }

  private rejection(error: unknown) {
    if (!(error instanceof ApiProblem)) return undefined;
    const { reason } = error.details;
    if (this.provider() === 'npm') {
      const missing = error.code === 'notFound' || error.code === 'invalidRequest';
      return missing ? 'No existe en npm' : undefined;
    }
    const rejected = reason === 'credentials' || reason === 'permissions';
    const what = this.provider() === 'render' ? 'esta clave' : 'este token';
    if (rejected || error.code === 'invalidRequest') return `${this.info().name} no acepta ${what}`;
    if (error.code === 'connectionInUse') return `${this.info().name} está en uso`;
    return undefined;
  }
}
