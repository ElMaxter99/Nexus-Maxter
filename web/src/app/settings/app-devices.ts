import { Component, computed, inject, signal } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { AppAlerts } from '../core/app-alerts';
import { SessionStore } from '../core/session';
import { onDay, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { Toggle } from '../ui/toggle';
import { device } from './device';
import { GroupHeading } from './group-heading';
import type { PushDevice } from './push';
import { SettingsData } from './settings-data';

const isPhone = ({ name }: PushDevice) => /^(iPhone|iPad|Android)/.test(name);

@Component({
  imports: [GroupHeading, Icon, LoadError, Toggle],
  template: `
    <nx-group-heading label="Avisos en la app" back="/settings/alerts" />
    @if (data.push.value()) {
      <section class="column">
        <h2>Dispositivos</h2>
        <ul class="list">
          <li class="row">
            <span class="tile"><nx-icon [name]="device.icon" [size]="19" /></span>
            <nx-toggle
              class="lines"
              [label]="hereName"
              [checked]="wanted() ?? data.activeHere()"
              [disabled]="busy() || (app.state() !== 'ready' && !data.activeHere())"
              (checkedChange)="change($event)"
            />
          </li>
          @for (other of others(); track other.id) {
            <li class="row">
              <span class="tile">
                <nx-icon [name]="isPhone(other) ? 'phone' : 'laptop'" [size]="19" />
              </span>
              <span class="lines">
                <span class="label-main">{{ other.name }}</span>
                <span class="label-sub">Activado {{ onDay(other.createdAt) }}</span>
              </span>
              <button
                class="button ghost"
                type="button"
                [attr.aria-label]="'Quitar ' + other.name"
                [disabled]="busy()"
                (click)="remove(other.id)"
              >
                Quitar
              </button>
            </li>
          }
        </ul>
      </section>
    } @else if (data.push.failure()) {
      <nx-load-error partial (retry)="data.push.load()" />
    } @else {
      <div class="column" aria-busy="true">
        <span class="skeleton half-block"></span>
      </div>
    }
  `,
})
export class AppDevices {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);
  protected readonly app = inject(AppAlerts);
  protected readonly data = inject(SettingsData);
  protected readonly device = device;
  protected readonly hereName = device.name.startsWith('Este')
    ? device.name
    : `Este ${device.name}`;
  protected readonly isPhone = isPhone;
  protected readonly onDay = onDay;
  protected readonly busy = signal(false);
  /** What was just chosen for this device, until the server answers. */
  protected readonly wanted = signal<boolean | undefined>(undefined);
  protected readonly others = computed(() =>
    (this.data.push.value()?.devices ?? []).filter(({ id }) => id !== this.app.device()),
  );

  protected change(enabled: boolean) {
    this.wanted.set(enabled);
    const here = this.app.device();
    if (!enabled && here) return this.remove(here);
    return this.run(async () => {
      const key = this.data.push.value()?.key;
      if (key && (await this.app.activate(key))) this.toasts.show('Avisos activados');
    }, 'No se han podido activar');
  }

  protected remove(id: string) {
    return this.run(() => this.api.delete(`/push/devices/${id}`));
  }

  private async run(action: () => Promise<unknown>, failure?: string) {
    this.busy.set(true);
    try {
      await action();
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') return this.session.forget();
      this.toasts.show(failure ?? problemText(error), 'bad');
    } finally {
      this.busy.set(false);
    }
    await this.data.push.load();
    this.wanted.set(undefined);
  }
}
