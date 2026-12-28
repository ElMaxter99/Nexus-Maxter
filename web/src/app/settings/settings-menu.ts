import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Installation } from '../core/installation';
import { displayName, plural } from '../core/text';
import { type Theme, ThemeStore } from '../core/theme';
import { isConnected } from '../telegram/telegram';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { device } from './device';
import { type GroupId, groups } from './groups';
import { SettingsData } from './settings-data';

const themeNames: Record<Theme, string> = {
  light: 'Tema claro',
  dark: 'Tema oscuro',
  system: 'Tema del sistema',
};

type Summary = { text?: string; loading?: boolean };

@Component({
  selector: 'nx-settings-menu',
  imports: [Badge, Icon, RouterLink],
  template: `
    <nav aria-label="Ajustes" class="settings-menu" [class.side]="!data.narrow()">
      <ul [class.list]="data.narrow()">
        @for (group of groups; track group.id) {
          @let summary = summaries()[group.id];
          <li>
            <a
              class="row"
              [routerLink]="'/settings/' + group.id"
              [attr.aria-current]="group.id === current() ? 'page' : null"
            >
              <span class="tile">
                <nx-icon [name]="group.id === 'app' ? device.icon : group.icon" [size]="20" />
              </span>
              <span class="lines">
                <span class="label-main">{{ group.label }}</span>
                @if (summary.text) {
                  <span class="label-sub">{{ summary.text }}</span>
                } @else if (summary.loading) {
                  <span class="skeleton summary"></span>
                }
              </span>
              @if (group.id === 'connections' && trouble(); as trouble) {
                @if (data.narrow()) {
                  <nx-badge kind="bad">{{ trouble }}</nx-badge>
                } @else {
                  <span class="trouble" role="img" [attr.aria-label]="trouble"></span>
                }
              }
              @if (data.narrow()) {
                <nx-icon class="chevron" name="chevron" [size]="18" />
              }
            </a>
          </li>
        }
      </ul>
    </nav>
  `,
})
export class SettingsMenu {
  readonly current = input<GroupId>();
  private readonly theme = inject(ThemeStore);
  private readonly installation = inject(Installation);
  protected readonly data = inject(SettingsData);
  protected readonly device = device;
  protected readonly groups = groups.filter(({ forUsers }) => !forUsers || !this.data.admin);

  protected readonly trouble = computed(() => {
    const expired = this.data.expired();
    if (expired) return plural(expired, 'caducada', 'caducadas');
    return this.data.lostAccess() ? 'Sin acceso' : undefined;
  });

  protected readonly summaries = computed((): Record<GroupId, Summary> => {
    const account = this.data.account.value();
    const links = this.data.links.value();
    const channels = [
      'Correo',
      ...(links && isConnected(links.telegram) ? ['Telegram'] : []),
      ...(this.data.push.value()?.devices.length ? ['App'] : []),
    ];
    const accountLoading = !account && !this.data.account.failure();
    const linksLoading = !links && !this.data.links.failure();
    return {
      account: {
        text:
          account &&
          `${displayName(account.username)} · ${plural(account.sessions.length, 'sesión', 'sesiones')}`,
        loading: accountLoading,
      },
      security: {
        text:
          account &&
          `${account.passkeys ? plural(account.passkeys, 'passkey', 'passkeys') : 'Sin passkeys'} · ${
            account.secondFactor === 'app' ? 'App activada' : 'Código por correo'
          }`,
        loading: accountLoading,
      },
      alerts: {
        text: links && new Intl.ListFormat('es').format(channels),
        loading: linksLoading,
      },
      app: {
        text: `${themeNames[this.theme.current()]}${this.installation.installed() ? ' · Instalada' : ''}`,
      },
      connections: { text: this.connected(), loading: linksLoading },
    };
  });

  private connected() {
    const connected = this.data.connected();
    if (!connected) return undefined;
    const { count, total } = connected;
    if (!count && !this.trouble()) return 'Sin conectar';
    return this.trouble() && this.data.narrow()
      ? `${count} de ${total}`
      : `${count} de ${total} conectadas`;
  }
}
