import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { providers } from '../connections/providers';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import type { Bot } from './telegram-bot';

const integrations = [
  { ...providers.github, detail: 'App de Nexus', provider: 'github' },
  { ...providers.vercel, detail: 'Integración de Nexus', provider: 'vercel' },
  { name: 'Telegram', icon: 'telegram', detail: 'Bot de avisos', provider: 'telegram' },
] as const;

@Component({
  imports: [Badge, Icon, LoadError, Page, RouterLink],
  template: `
    <nx-page heading="Integraciones">
      @if (rows(); as all) {
        <ul class="list settings-list">
          @for (row of all; track row.provider) {
            <li>
              <a class="row" [routerLink]="row.path">
                <span class="tile"><nx-icon [name]="row.icon" [size]="19" /></span>
                <span class="lines">
                  <span class="label-main">{{ row.name }}</span>
                  <span class="label-sub">{{ row.detail }}</span>
                </span>
                <nx-badge [kind]="row.active ? 'ok' : 'wait'">
                  {{ row.active ? 'Activa' : 'Pendiente' }}
                </nx-badge>
                <nx-icon class="chevron" name="chevron" [size]="18" />
              </a>
            </li>
          }
        </ul>
      } @else if (stored.failure()) {
        <nx-load-error text="No se han podido cargar" (retry)="stored.load()" />
      } @else {
        <ul class="list settings-list" aria-busy="true">
          @for (row of [1, 2, 3]; track row) {
            <li class="row">
              <span class="skeleton tile"></span>
              <span class="lines stack tight">
                <span class="skeleton text"></span>
                <span class="skeleton text short"></span>
              </span>
            </li>
          }
        </ul>
      }
    </nx-page>
  `,
})
export class Integrations {
  private readonly api = inject(Api);
  protected readonly stored = createLoader(async () => {
    const [all, bot] = await Promise.all([
      this.api.get<{ provider: string; configured: boolean }[]>('/admin/integrations'),
      this.api.get<Bot | null>('/admin/integrations/telegram'),
    ]);
    return { all, bot };
  });
  protected readonly rows = computed(() => {
    const stored = this.stored.value();
    return (
      stored &&
      integrations.map((integration) => ({
        ...integration,
        detail:
          integration.provider === 'telegram' && stored.bot
            ? `@${stored.bot.username}`
            : integration.detail,
        path:
          integration.provider === 'telegram' && !stored.bot
            ? '/integrations/telegram/token'
            : `/integrations/${integration.provider}`,
        active: stored.all.some(
          ({ provider, configured }) => configured && provider === integration.provider,
        ),
      }))
    );
  });
}
