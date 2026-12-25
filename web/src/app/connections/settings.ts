import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AlertSettings } from '../alerts/alert-settings';
import { Api } from '../core/api';
import { SessionStore } from '../core/session';
import { displayName, plural } from '../core/text';
import { ThemeStore, themes } from '../core/theme';
import { Brand } from '../shell/brand';
import { Page } from '../shell/page';
import { accountStatus, isConnected, type Telegram } from '../telegram/telegram';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Segments } from '../ui/segments';
import { AppSettings } from './app-settings';
import { expiryOf } from './expiry';
import { FirstSteps } from './first-steps';
import { type Connection, providers } from './providers';

const notConnected = { kind: 'off', label: 'Sin conectar' } as const;

@Component({
  imports: [AlertSettings, AppSettings, Badge, Brand, Icon, LoadError, Page, RouterLink, Segments],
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
          @if (loaded.value(); as current) {
            <ul class="list">
              @for (connection of current.connections; track connection.provider) {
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
              @if (current.telegram.bot) {
                <li>
                  <a
                    class="row"
                    [routerLink]="
                      current.telegram.account
                        ? '/connections/telegram'
                        : '/connections/telegram/connect'
                    "
                  >
                    <span class="tile"><nx-icon name="telegram" [size]="19" /></span>
                    <span class="lines">
                      <span class="label-main">Telegram</span>
                      <span class="label-sub">
                        {{ current.telegram.account?.name ?? 'Sin conectar' }}
                      </span>
                    </span>
                    <nx-badge [kind]="telegramStatus().kind">{{ telegramStatus().label }}</nx-badge>
                    <nx-icon class="chevron" name="chevron" [size]="18" />
                  </a>
                </li>
              }
            </ul>
          } @else if (loaded.failure()) {
            <nx-load-error partial (retry)="loaded.load()" />
          } @else {
            <span class="skeleton block" aria-busy="true"></span>
          }
        </div>
        <nx-app-settings />
        <div class="column">
          <nx-alert-settings [telegram]="telegramAlerts()" />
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
  protected readonly loaded = createLoader(async () => {
    const [connections, telegram] = await Promise.all([
      this.api.get<Connection[]>('/connections'),
      this.api.get<Telegram>('/telegram'),
    ]);
    return { connections, telegram };
  });
  protected readonly telegramStatus = computed(() => {
    const account = this.loaded.value()?.telegram.account;
    return account ? accountStatus(account) : notConnected;
  });
  protected readonly telegramAlerts = computed(() => {
    const telegram = this.loaded.value()?.telegram;
    return telegram && isConnected(telegram) ? telegram.account?.alerts : undefined;
  });

  constructor() {
    inject(FirstSteps).finish();
  }

  protected statusOf(connection: Connection) {
    if (!connection.account) return notConnected;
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
