import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { AppAlerts } from '../core/app-alerts';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { type AlertPreferences, accountStatus, isConnected } from '../telegram/telegram';
import { telegramPage } from '../telegram/telegram-place';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Toggle } from '../ui/toggle';
import { AppChannel } from './app-channel';
import { GroupHeading } from './group-heading';
import { SettingsData } from './settings-data';

type Alert = {
  id: keyof AlertPreferences;
  name: string;
  icon: IconName;
  tone: 'accent' | 'ok' | 'wait' | 'bad';
};

type Topic = { name: string; alerts: Alert[] };

const userTopics: Topic[] = [
  {
    name: 'Despliegues',
    alerts: [
      { id: 'proFailure', name: 'Fallos en PRO', icon: 'warning', tone: 'bad' },
      { id: 'preFailure', name: 'Fallos en PRE', icon: 'warning', tone: 'wait' },
      { id: 'approvalPending', name: 'Pendiente de aprobar', icon: 'clock', tone: 'accent' },
      { id: 'success', name: 'Despliegue correcto', icon: 'check', tone: 'ok' },
    ],
  },
  {
    name: 'Conexiones',
    alerts: [{ id: 'connections', name: 'Tokens y conexiones', icon: 'key', tone: 'accent' }],
  },
];

const adminTopics: Topic[] = [
  {
    name: 'Nexus',
    alerts: [
      { id: 'failure', name: 'Fallo al desplegar', icon: 'warning', tone: 'bad' },
      { id: 'approval', name: 'Pendiente de aprobar', icon: 'clock', tone: 'accent' },
      { id: 'installed', name: 'Versión instalada', icon: 'check', tone: 'ok' },
    ],
  },
  {
    name: 'Integraciones',
    alerts: [{ id: 'access', name: 'Sin acceso', icon: 'external', tone: 'bad' }],
  },
  {
    name: 'Seguridad',
    alerts: [
      { id: 'signIn', name: 'Entrada en tu cuenta', icon: 'signIn', tone: 'accent' },
      { id: 'blocked', name: 'Entradas bloqueadas', icon: 'lock', tone: 'wait' },
    ],
  },
];

@Component({
  imports: [AppChannel, Badge, GroupHeading, Icon, LoadError, RouterLink, Toggle],
  template: `
    <nx-group-heading label="Avisos">
      @if (ready()) {
        <button class="button" type="button" [disabled]="testing()" (click)="test()">
          <nx-icon [name]="testing() ? 'spinner' : 'mail'" [size]="18" />
          {{ testing() ? 'Enviando prueba' : 'Enviar prueba' }}
        </button>
      }
    </nx-group-heading>
    @if (ready(); as current) {
      <section class="column">
        <h2>Canales</h2>
        <ul class="list">
          <li class="row">
            <span class="tile"><nx-icon name="mail" [size]="19" /></span>
            <span class="lines">
              <span class="label-main">Correo</span>
              <span class="label-sub">{{ data.user?.email }}</span>
            </span>
            <nx-badge kind="ok">Activo</nx-badge>
          </li>
          @if (telegram(); as telegram) {
            @if (telegram.account; as account) {
              @let status = accountStatus(account);
              <li>
                <a class="row" [routerLink]="telegramPath">
                  <span class="tile"><nx-icon name="telegram" [size]="19" /></span>
                  <span class="lines">
                    <span class="label-main">Telegram</span>
                    <span class="label-sub">{{ account.name }}</span>
                  </span>
                  <nx-badge [kind]="status.kind">
                    {{ status.kind === 'ok' ? 'Activo' : status.label }}
                  </nx-badge>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              </li>
            } @else if (telegram.bot) {
              <li class="row">
                <span class="tile"><nx-icon name="telegram" [size]="19" /></span>
                <span class="lines">
                  <span class="label-main">Telegram</span>
                  <span class="label-sub">Sin conectar</span>
                </span>
                <a
                  class="button"
                  [routerLink]="telegramPath + '/connect'"
                  aria-label="Conectar Telegram"
                >
                  Conectar
                </a>
              </li>
            }
          }
          @if (offersApp()) {
            <li><nx-app-channel /></li>
          }
        </ul>
      </section>
      @if (data.narrow()) {
        <button class="button wide" type="button" [disabled]="testing()" (click)="test()">
          <nx-icon [name]="testing() ? 'spinner' : 'mail'" [size]="18" />
          {{ testing() ? 'Enviando prueba' : 'Enviar prueba' }}
        </button>
      }
      @for (topic of topics; track topic.name) {
        <section class="topic" [class.two-channels]="channels() === 2" [class.three-channels]="channels() === 3">
          <header>
            <h2>{{ topic.name }}</h2>
            <span class="channel" aria-hidden="true"><nx-icon name="mail" [size]="17" />Correo</span>
            @if (chosen()) {
              <span class="channel" aria-hidden="true">
                <nx-icon name="telegram" [size]="17" />Telegram
              </span>
            }
            @if (inApp()) {
              <span class="channel" aria-hidden="true"><nx-icon name="bell" [size]="17" />App</span>
            }
          </header>
          <ul>
            @for (alert of topic.alerts; track alert.id) {
              <li>
                <span class="alert-name" aria-hidden="true">
                  <nx-icon [class]="alert.tone" [name]="alert.icon" [size]="20" />
                  {{ alert.name }}
                </span>
                <nx-toggle
                  bare
                  [label]="alert.name + ' por correo'"
                  [checked]="!!current[alert.id]"
                  (checkedChange)="change(alert.id, $event)"
                />
                @if (chosen(); as chosen) {
                  <nx-toggle
                    bare
                    [label]="alert.name + ' por Telegram'"
                    [checked]="!!chosen[alert.id]"
                    (checkedChange)="changeTelegram(alert.id, $event)"
                  />
                }
                @if (inApp(); as inApp) {
                  <nx-toggle
                    bare
                    [label]="alert.name + ' en la app'"
                    [checked]="!!inApp[alert.id]"
                    (checkedChange)="changeApp(alert.id, $event)"
                  />
                }
              </li>
            }
          </ul>
        </section>
      }
    } @else if (preferences.failure()) {
      <nx-load-error partial (retry)="preferences.load()" />
    } @else {
      <div class="column" aria-busy="true">
        <span class="skeleton half-block"></span>
        <span class="skeleton block"></span>
      </div>
    }
  `,
})
export class AlertsGroup {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);
  private readonly app = inject(AppAlerts);
  protected readonly data = inject(SettingsData);
  protected readonly topics = this.data.admin ? adminTopics : userTopics;
  protected readonly telegramPath = telegramPage(this.data.admin).path;
  protected readonly accountStatus = accountStatus;
  protected readonly testing = signal(false);
  protected readonly preferences = createLoader(() => this.api.get<AlertPreferences>('/alerts'));
  private saving: Promise<void> = Promise.resolve();

  protected readonly telegram = computed(() => this.data.links.value()?.telegram);
  /** What the account gets by Telegram, when it is connected. */
  protected readonly chosen = computed(() => {
    const telegram = this.telegram();
    return telegram && isConnected(telegram) ? telegram.account?.alerts : undefined;
  });
  /** What the devices of the account get, when there is any. */
  protected readonly inApp = computed(() => {
    const push = this.data.push.value();
    return push?.devices.length ? push.alerts : undefined;
  });
  protected readonly offersApp = computed(
    () => !!this.data.push.value() && (this.app.state() !== 'unavailable' || !!this.inApp()),
  );
  protected readonly channels = computed(
    () => 1 + Number(!!this.chosen()) + Number(!!this.inApp()),
  );
  /** Without an answer about the other channels, the alerts by email can still be chosen. */
  protected readonly ready = computed(() => {
    const { links, push } = this.data;
    const answered = (this.telegram() || links.failure()) && (push.value() || push.failure());
    return answered ? this.preferences.value() : undefined;
  });

  protected change(alert: keyof AlertPreferences, enabled: boolean) {
    this.set(alert, enabled);
    this.saving = this.saving.then(async () => {
      try {
        await this.api.put('/alerts', this.preferences.value());
      } catch (error) {
        this.set(alert, !enabled);
        await this.explain(error, this.data.admin ? 'No se ha podido guardar' : undefined);
      }
    });
    return this.saving;
  }

  protected changeTelegram(alert: keyof AlertPreferences, enabled: boolean) {
    this.setTelegram(alert, enabled);
    this.saving = this.saving.then(async () => {
      try {
        await this.api.put('/telegram/alerts', this.chosen());
      } catch (error) {
        this.setTelegram(alert, !enabled);
        await this.explain(error, this.data.admin ? 'No se ha podido guardar' : undefined);
      }
    });
    return this.saving;
  }

  protected changeApp(alert: keyof AlertPreferences, enabled: boolean) {
    this.setApp(alert, enabled);
    this.saving = this.saving.then(async () => {
      try {
        await this.api.put('/push/alerts', this.inApp());
      } catch (error) {
        this.setApp(alert, !enabled);
        await this.explain(error, this.data.admin ? 'No se ha podido guardar' : undefined);
      }
    });
    return this.saving;
  }

  protected async test() {
    this.testing.set(true);
    try {
      await this.api.post('/alerts/test');
      this.toasts.show(this.channels() > 1 ? 'Prueba enviada' : 'Correo de prueba enviado');
    } catch (error) {
      await this.explain(error);
    } finally {
      this.testing.set(false);
    }
  }

  private set(alert: keyof AlertPreferences, enabled: boolean) {
    const current = this.preferences.value();
    if (current) this.preferences.set({ ...current, [alert]: enabled });
  }

  private setTelegram(alert: keyof AlertPreferences, enabled: boolean) {
    const links = this.data.links.value();
    const account = links?.telegram.account;
    if (!links || !account) return;
    const alerts = { ...account.alerts, [alert]: enabled };
    this.data.links.set({
      ...links,
      telegram: { ...links.telegram, account: { ...account, alerts } },
    });
  }

  private setApp(alert: keyof AlertPreferences, enabled: boolean) {
    const push = this.data.push.value();
    if (push) this.data.push.set({ ...push, alerts: { ...push.alerts, [alert]: enabled } });
  }

  private async explain(error: unknown, text = problemText(error)) {
    if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
    else this.toasts.show(text, 'bad');
  }
}
