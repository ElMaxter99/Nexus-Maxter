import { Component, inject, model, signal } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Toggle } from '../ui/toggle';

const alertNames = {
  proFailure: 'Fallos en PRO',
  preFailure: 'Fallos en PRE',
  approvalPending: 'Pendiente de aprobar',
  connections: 'Tokens y conexiones',
  success: 'Despliegue correcto',
};

export type AlertPreferences = Record<keyof typeof alertNames, boolean>;

@Component({
  selector: 'nx-alert-settings',
  imports: [Icon, LoadError, Toggle],
  template: `
    <section class="column">
      <h2>{{ telegram() ? 'Avisos' : 'Avisos por correo' }}</h2>
      @if (preferences.value(); as current) {
        @if (telegram(); as chosen) {
          <div class="list channels">
            <div class="channel-names" aria-hidden="true">
              <span>Correo</span>
              <span>Telegram</span>
            </div>
            <ul>
              @for (alert of alerts; track alert) {
                <li>
                  <span aria-hidden="true">{{ names[alert] }}</span>
                  <nx-toggle
                    bare
                    [label]="names[alert] + ' por correo'"
                    [checked]="current[alert]"
                    (checkedChange)="change(alert, $event)"
                  />
                  <nx-toggle
                    bare
                    [label]="names[alert] + ' por Telegram'"
                    [checked]="chosen[alert]"
                    (checkedChange)="changeTelegram(alert, $event)"
                  />
                </li>
              }
            </ul>
          </div>
        } @else {
          <ul class="list conditions">
            @for (alert of alerts; track alert) {
              <li>
                <nx-toggle
                  [label]="names[alert]"
                  [checked]="current[alert]"
                  (checkedChange)="change(alert, $event)"
                />
              </li>
            }
          </ul>
        }
        <button class="button" type="button" [disabled]="testing()" (click)="test()">
          <nx-icon [name]="testing() ? 'spinner' : 'mail'" [size]="18" />
          {{ testing() ? 'Enviando prueba' : 'Enviar prueba' }}
        </button>
      } @else if (preferences.failure()) {
        <nx-load-error partial (retry)="preferences.load()" />
      } @else {
        <span class="skeleton block"></span>
      }
    </section>
  `,
})
export class AlertSettings {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);
  protected readonly names = alertNames;
  protected readonly alerts = Object.keys(alertNames) as (keyof AlertPreferences)[];
  protected readonly testing = signal(false);
  protected readonly preferences = createLoader(() => this.api.get<AlertPreferences>('/alerts'));
  private saving: Promise<void> = Promise.resolve();

  /** What the account gets by Telegram, when it is connected. */
  readonly telegram = model<AlertPreferences>();

  protected change(alert: keyof AlertPreferences, enabled: boolean) {
    this.set(alert, enabled);
    this.saving = this.saving.then(async () => {
      try {
        await this.api.put('/alerts', this.preferences.value());
      } catch (error) {
        this.set(alert, !enabled);
        await this.explain(error);
      }
    });
    return this.saving;
  }

  protected changeTelegram(alert: keyof AlertPreferences, enabled: boolean) {
    this.setTelegram(alert, enabled);
    this.saving = this.saving.then(async () => {
      try {
        await this.api.put('/telegram/alerts', this.telegram());
      } catch (error) {
        this.setTelegram(alert, !enabled);
        await this.explain(error);
      }
    });
    return this.saving;
  }

  protected async test() {
    this.testing.set(true);
    try {
      await this.api.post('/alerts/test');
      this.toasts.show(this.telegram() ? 'Prueba enviada' : 'Correo de prueba enviado');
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
    const current = this.telegram();
    if (current) this.telegram.set({ ...current, [alert]: enabled });
  }

  private async explain(error: unknown) {
    if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
    else this.toasts.show(problemText(error), 'bad');
  }
}
