import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { RecoveryCodes } from '../access/recovery-codes';
import { FirstSteps } from '../connections/first-steps';
import { Brand } from '../shell/brand';
import { Page } from '../shell/page';
import { groupPage, groups } from './groups';
import { NewCodes } from './new-codes';
import { SettingsData } from './settings-data';
import { SettingsMenu } from './settings-menu';

@Component({
  imports: [Brand, Page, RecoveryCodes, RouterOutlet, SettingsMenu],
  providers: [NewCodes, SettingsData],
  template: `
    @if (newCodes.shown(); as codes) {
      <nx-page heading="Códigos de recuperación" [form]="true" [task]="true">
        <nx-recovery-codes [codes]="codes" />
        <button foot class="button primary" type="button" (click)="newCodes.saved()">
          Los he guardado
        </button>
      </nx-page>
    } @else {
      <nx-page [heading]="heading()" [back]="back()">
        <div [class.settings-columns]="!data.narrow()">
          @if (!data.narrow()) {
            <nx-settings-menu [current]="group()?.id ?? 'account'" />
          }
          <div class="settings-group"><router-outlet /></div>
        </div>
        @if (data.narrow() && !group()) {
          <nx-brand class="page-brand" />
        }
      </nx-page>
    }
  `,
})
export class Settings {
  private readonly router = inject(Router);
  protected readonly newCodes = inject(NewCodes);
  protected readonly data = inject(SettingsData);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(({ urlAfterRedirects }) => urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  protected readonly group = computed(() => {
    const id = this.url().split(/[?#]/)[0]?.split('/')[2];
    return groups.find((group) => group.id === id);
  });
  private readonly inDevices = computed(() => this.url().startsWith('/settings/alerts/app'));
  protected readonly heading = computed(() => {
    if (!this.data.narrow()) return 'Ajustes';
    return this.inDevices() ? 'Avisos en la app' : (this.group()?.label ?? 'Ajustes');
  });
  protected readonly back = computed(() => {
    if (this.heading() === 'Ajustes') return undefined;
    return this.inDevices() ? groupPage('alerts') : { path: '/settings', label: 'Ajustes' };
  });

  constructor() {
    inject(FirstSteps).finish();
  }
}
