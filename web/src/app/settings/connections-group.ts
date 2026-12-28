import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { expiryOf } from '../connections/expiry';
import { type Connection, providers } from '../connections/providers';
import { plural } from '../core/text';
import { accountStatus } from '../telegram/telegram';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { GroupHeading } from './group-heading';
import { SettingsData } from './settings-data';

const notConnected = { kind: 'off', label: 'Sin conectar' } as const;

@Component({
  imports: [Badge, GroupHeading, Icon, LoadError, RouterLink],
  template: `
    <nx-group-heading label="Conexiones" />
    @if (data.links.value(); as current) {
      <ul class="list">
        @for (connection of current.connections; track connection.provider) {
          @let status = statusOf(connection);
          <li>
            <a class="row" [routerLink]="['/connections', connection.provider]">
              <span class="tile">
                <nx-icon [name]="providers[connection.provider].icon" [size]="19" />
              </span>
              <span class="lines">
                <span class="label-main">{{ providers[connection.provider].name }}</span>
                <span class="label-sub">{{ describe(connection) }}</span>
              </span>
              <nx-badge [kind]="status.kind">{{ status.label }}</nx-badge>
              <nx-icon class="chevron" name="chevron" [size]="18" />
            </a>
          </li>
        }
        @if (current.telegram.bot) {
          <li>
            <a
              class="row"
              [routerLink]="
                current.telegram.account ? '/connections/telegram' : '/connections/telegram/connect'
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
    } @else if (data.links.failure()) {
      <nx-load-error partial (retry)="data.links.load()" />
    } @else {
      <span class="skeleton block" aria-busy="true"></span>
    }
  `,
})
export class ConnectionsGroup {
  protected readonly data = inject(SettingsData);
  protected readonly providers = providers;
  protected readonly telegramStatus = computed(() => {
    const account = this.data.links.value()?.telegram.account;
    return account ? accountStatus(account) : notConnected;
  });

  protected statusOf(connection: Connection) {
    if (!connection.account) return notConnected;
    const expiry = expiryOf(connection);
    if (expiry?.kind === 'bad') return { kind: 'bad', label: 'Caducada' } as const;
    if (connection.lostAccess) return { kind: 'bad', label: 'Sin acceso' } as const;
    return expiry?.kind === 'wait' ? expiry : ({ kind: 'ok', label: 'Conectado' } as const);
  }

  protected describe({ provider, account, accounts }: Connection) {
    if (!account) return 'Sin conectar';
    if (provider === 'github' && accounts) return plural(accounts, 'cuenta', 'cuentas');
    if (provider === 'npm' && accounts && accounts > 1)
      return plural(accounts, 'cuenta', 'cuentas');
    return account;
  }
}
