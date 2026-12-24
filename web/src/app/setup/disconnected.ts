import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../ui/icon';

const providers = {
  github: { name: 'GitHub', icon: 'branch' },
  vercel: { name: 'Vercel', icon: 'globe' },
  render: { name: 'Render', icon: 'cloud' },
} as const;

@Component({
  selector: 'nx-disconnected',
  imports: [Icon, RouterLink],
  template: `
    <div class="empty">
      <span class="emblem accent"><nx-icon [name]="providers[provider()].icon" [size]="32" /></span>
      <h2>{{ providers[provider()].name }} sin conectar</h2>
      <a class="button primary" [routerLink]="'/connections/' + provider()">
        Conectar {{ providers[provider()].name }}
      </a>
    </div>
  `,
})
export class Disconnected {
  readonly provider = input.required<keyof typeof providers>();
  protected readonly providers = providers;
}
