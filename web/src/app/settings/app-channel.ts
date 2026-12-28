import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiProblem } from '../core/api';
import { AppAlerts } from '../core/app-alerts';
import { Installation } from '../core/installation';
import { SessionStore } from '../core/session';
import { Toasts } from '../core/toasts';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { device } from './device';
import { devicesText } from './push';
import { SettingsData } from './settings-data';
import { installSteps, installTitle, type Step, StepsDialog } from './steps-dialog';

const isApple = device.name === 'iPhone' || device.name === 'iPad';

const permitTitle = isApple ? `Permitir en el ${device.name}` : 'Permitir en el navegador';
const permitSteps: Step[] = isApple
  ? [
      { text: 'Ajustes', icon: 'gear' },
      { text: 'Notificaciones', icon: 'bell' },
      { text: 'Nexus', icon: 'soldier' },
      { text: 'Permitir notificaciones', icon: 'check' },
    ]
  : [
      { text: 'Ajustes del sitio', icon: 'gear' },
      { text: 'Notificaciones', icon: 'bell' },
      { text: 'Permitir', icon: 'check' },
    ];

@Component({
  selector: 'nx-app-channel',
  imports: [Badge, Icon, RouterLink, StepsDialog],
  template: `
    @if (state() === 'active') {
      <a class="row" routerLink="/settings/alerts/app">
        <span class="tile"><nx-icon name="bell" [size]="19" /></span>
        <span class="lines">
          <span class="label-main">App</span>
          <span class="label-sub">{{ devices() }}</span>
        </span>
        <nx-badge kind="ok">Activo</nx-badge>
        <nx-icon class="chevron" name="chevron" [size]="18" />
      </a>
    } @else {
      <div class="row">
        <span class="tile"><nx-icon name="bell" [size]="19" /></span>
        <span class="lines">
          <span class="label-main">App</span>
          @if (state() === 'blocked') {
            <span class="label-sub blocked">Bloqueados</span>
          } @else {
            <span class="label-sub">
              {{ devices() || (state() === 'missing' ? 'Sin instalar' : 'Sin activar') }}
            </span>
          }
        </span>
        @switch (state()) {
          @case ('missing') {
            <button
              class="button"
              type="button"
              aria-label="Instalar la app"
              [disabled]="installation.installing()"
              (click)="install()"
            >
              Instalar
            </button>
          }
          @case ('blocked') {
            <button
              class="button"
              type="button"
              aria-label="Permitir los avisos en la app"
              (click)="explaining.set('permission')"
            >
              Permitir
            </button>
          }
          @case ('ready') {
            <button
              class="button"
              type="button"
              [attr.aria-label]="activating() ? null : 'Activar los avisos en la app'"
              [attr.aria-busy]="activating() || null"
              [disabled]="activating()"
              (click)="activate()"
            >
              @if (activating()) {
                <nx-icon name="spinner" [size]="18" />
                Activando
              } @else {
                Activar
              }
            </button>
          }
        }
      </div>
    }
    @switch (explaining()) {
      @case ('installation') {
        <nx-steps-dialog
          [heading]="installTitle"
          [steps]="installSteps"
          (closed)="explaining.set(undefined)"
        />
      }
      @case ('permission') {
        <nx-steps-dialog
          [heading]="permitTitle"
          [steps]="permitSteps"
          (closed)="explaining.set(undefined)"
        />
      }
    }
  `,
})
export class AppChannel {
  private readonly data = inject(SettingsData);
  private readonly app = inject(AppAlerts);
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);
  protected readonly installation = inject(Installation);
  protected readonly installTitle = installTitle;
  protected readonly installSteps = installSteps;
  protected readonly permitTitle = permitTitle;
  protected readonly permitSteps = permitSteps;
  protected readonly activating = signal(false);
  protected readonly explaining = signal<'installation' | 'permission' | undefined>(undefined);

  protected readonly devices = computed(() => devicesText(this.data.push.value()?.devices ?? []));
  protected readonly state = computed(() => {
    const state = this.app.state();
    return state === 'ready' && this.data.activeHere() ? 'active' : state;
  });

  protected install() {
    if (this.installation.byHand) this.explaining.set('installation');
    else void this.installation.install();
  }

  protected async activate() {
    const key = this.data.push.value()?.key;
    if (!key) return;
    this.activating.set(true);
    try {
      if (!(await this.app.activate(key))) return;
      await this.data.push.load();
      this.toasts.show('Avisos activados');
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else this.toasts.show('No se han podido activar', 'bad');
    } finally {
      this.activating.set(false);
    }
  }
}
