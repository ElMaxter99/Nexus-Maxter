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
  { name: 'Correo', icon: 'mail', detail: 'Códigos y avisos', provider: 'mail' },
  { name: 'Telegram', icon: 'telegram', detail: 'Bot de avisos', provider: 'telegram' },
] as const;

const mailers = { resend: 'Resend', smtp: 'SMTP' } as const;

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
          @for (row of [1, 2, 3, 4]; track row) {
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
    const [all, bot, mail] = await Promise.all([
      this.api.get<{ provider: string; configured: boolean }[]>('/admin/integrations'),
      this.api.get<Bot | null>('/admin/integrations/telegram'),
      this.api.get<{ provider: keyof typeof mailers } | null>('/admin/mail'),
    ]);
    const active = new Set(all.flatMap(({ provider, configured }) => (configured ? provider : [])));
    if (mail) active.add('mail');
    const details: Partial<Record<string, string>> = {
      telegram: bot ? `@${bot.username}` : undefined,
      mail: mail ? mailers[mail.provider] : undefined,
    };
    return { active, details };
  });
  protected readonly rows = computed(() => {
    const stored = this.stored.value();
    return (
      stored &&
      integrations.map((integration) => ({
        ...integration,
        detail: stored.details[integration.provider] ?? integration.detail,
        path:
          integration.provider === 'telegram' && !stored.active.has('telegram')
            ? '/integrations/telegram/token'
            : `/integrations/${integration.provider}`,
        active: stored.active.has(integration.provider),
      }))
    );
  });
}
