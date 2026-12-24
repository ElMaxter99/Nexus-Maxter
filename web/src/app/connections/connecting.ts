import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import type { Outcome } from './connect';
import { FirstSteps } from './first-steps';
import { goTo } from './go-to';
import { isProvider, providers } from './providers';

/** Where GitHub and Vercel send people back. */
@Component({
  imports: [Icon, Page],
  template: `
    <nx-page [heading]="'Conectar ' + info().name" form="open" [task]="true">
      <ul class="card checks" role="status">
        <li>
          <span class="dot ok"><nx-icon name="check" [size]="15" [weight]="2.25" /></span>
          Permiso concedido
        </li>
        <li>
          @if (installUrl()) {
            <span class="dot todo"></span>
            Elegir repositorios
          } @else {
            <span class="dot run"><nx-icon name="spinner" [size]="15" [weight]="2.25" /></span>
            {{ info().searching }}
          }
        </li>
      </ul>
      <ng-container foot>
        @if (installUrl()) {
          <a class="button primary" [href]="installUrl()">
            <nx-icon name="external" [size]="18" />
            Elegir en GitHub
          </a>
        } @else {
          <button class="button primary" type="button" disabled aria-busy="true">
            <nx-icon name="spinner" [size]="18" />
            Conectando
          </button>
        }
      </ng-container>
    </nx-page>
  `,
})
export class Connecting {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(SessionStore);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  private readonly steps = inject(FirstSteps);
  private readonly goTo = inject(goTo);
  readonly provider = input.required<string>();
  readonly code = input<string>();
  readonly state = input<string>();
  readonly error = input<string>();
  readonly installed = input<string>(undefined, { alias: 'setup_action' });
  protected readonly installUrl = signal<string | undefined>(undefined);
  protected readonly info = computed(() => {
    const provider = this.provider();
    return providers[isProvider(provider) ? provider : 'github'];
  });

  constructor() {
    void Promise.resolve().then(() => this.finish());
  }

  private async finish() {
    if (this.error()) return this.giveUp('cancelled');
    try {
      const provider = this.provider();
      const code = this.code();
      const state = this.state();
      if (!code && this.installed()) {
        const authorization = await this.confirmation.guard(() =>
          this.api.post<{ url: string }>(`/connections/${provider}/authorization`),
        );
        if (authorization === cancelled) return this.giveUp('cancelled');
        return this.goTo(authorization.url);
      }
      if (!code || !state) return this.giveUp('expired');
      const connection = await this.confirmation.guard(() =>
        this.api.post<{ connected: boolean; installUrl?: string }>(`/connections/${provider}`, {
          code,
          state,
        }),
      );
      if (connection === cancelled) return this.giveUp('cancelled');
      if (!connection.connected) return this.installUrl.set(connection.installUrl);
      this.toasts.show(`${this.info().name} conectado`);
      const { path, query } = this.steps.home;
      await this.router.navigate([path], { queryParams: query, replaceUrl: true });
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') {
        return this.session.forget();
      }
      const expired = error instanceof ApiProblem && error.code === 'authorizationExpired';
      await this.giveUp(expired ? 'expired' : 'failed');
    }
  }

  private giveUp(outcome: Outcome) {
    return this.router.navigate(['/connections', this.provider(), 'connect'], {
      queryParams: { outcome },
      replaceUrl: true,
    });
  }
}
