import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MailAlerts } from '../alerts/mail-alerts';
import { Api } from '../core/api';
import { SessionStore } from '../core/session';
import { displayName, plural } from '../core/text';
import { ThemeStore, themes } from '../core/theme';
import { Brand } from '../shell/brand';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Segments } from '../ui/segments';
import { AppSettings } from './app-settings';
import { expiryOf } from './expiry';
import { FirstSteps } from './first-steps';
import { type Connection, providers } from './providers';

@Component({
  imports: [AppSettings, Badge, Brand, Icon, LoadError, MailAlerts, Page, RouterLink, Segments],
  template: `
    <nx-page heading="Ajustes">
      <div class="columns settings">
        <div class="column">
          <a class="option" routerLink="/account">
            <span class="tile round"><nx-icon name="user" [size]="24" /></span>
            <span class="lines">
              <span class="label-main">{{ displayName(user?.username ?? '') }}</span>
              <span class="label-sub">{{ user?.email }}</span>
            </span>
            <nx-icon class="chevron" name="chevron" [size]="18" />
          </a>
          <h2>Conexiones</h2>
          @if (connections.value(); as all) {
            <ul class="list">
              @for (connection of all; track connection.provider) {
                <li>
                  <a class="row" [routerLink]="['/connections', connection.provider]">
                    <span class="tile">
                      <nx-icon [name]="providers[connection.provider].icon" [size]="19" />
                    </span>
                    <span class="lines">
                      <span class="label-main">{{ providers[connection.provider].name }}</span>
                      <span class="label-sub">{{ describe(connection) }}</span>
                    </span>
                    @if (statusOf(connection); as status) {
                      <nx-badge [kind]="status.kind">{{ status.label }}</nx-badge>
                    }
                    <nx-icon class="chevron" name="chevron" [size]="18" />
                  </a>
                </li>
              }
            </ul>
          } @else if (connections.failure()) {
            <nx-load-error partial (retry)="connections.load()" />
          } @else {
            <span class="skeleton block" aria-busy="true"></span>
          }
        </div>
        <nx-app-settings />
        <div class="column">
          <nx-mail-alerts />
          <h2>Tema</h2>
          <nx-segments
            label="Tema"
            [options]="themes"
            [value]="theme.current()"
            (valueChange)="theme.choose($event)"
          />
        </div>
      </div>
      <nx-brand class="page-brand" />
    </nx-page>
  `,
})
export class Settings {
  private readonly api = inject(Api);
  protected readonly user = inject(SessionStore).current()?.user;
  protected readonly theme = inject(ThemeStore);
  protected readonly themes = themes;
  protected readonly providers = providers;
  protected readonly displayName = displayName;
  protected readonly connections = createLoader(() => this.api.get<Connection[]>('/connections'));

  constructor() {
    inject(FirstSteps).finish();
  }

  protected statusOf(connection: Connection) {
    if (!connection.account) return { kind: 'off', label: 'Sin conectar' } as const;
    const expiry = expiryOf(connection);
    if (!expiry || expiry.kind === 'ok') return { kind: 'ok', label: 'Conectado' } as const;
    return expiry;
  }

  protected describe({ provider, account, accounts }: Connection) {
    if (!account) return 'Sin conectar';
    if (provider === 'github' && accounts) return plural(accounts, 'cuenta', 'cuentas');
    if (provider === 'npm' && accounts && accounts > 1)
      return plural(accounts, 'cuenta', 'cuentas');
    return account;
  }
}
