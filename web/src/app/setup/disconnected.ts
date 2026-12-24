import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FirstSteps } from '../connections/first-steps';
import { Icon } from '../ui/icon';
import { Draft } from './draft';

const providers = {
  github: { name: 'GitHub', icon: 'git' },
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
      <a class="button primary" [routerLink]="'/connections/' + provider()" (click)="steps.leaveComponent(draft.repository())">
        Conectar {{ providers[provider()].name }}
      </a>
    </div>
  `,
})
export class Disconnected {
  readonly provider = input.required<keyof typeof providers>();
  protected readonly providers = providers;
  protected readonly steps = inject(FirstSteps);
  protected readonly draft = inject(Draft);
}
