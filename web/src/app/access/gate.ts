import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';

@Component({
  selector: 'nx-gate',
  imports: [Icon, RouterLink],
  template: `
    <main class="gate">
      @if (back(); as link) {
        <a class="icon-button gate-back" [routerLink]="link" aria-label="Volver">
          <nx-icon name="back" [size]="22" />
        </a>
      } @else if (stepped()) {
        <button
          class="icon-button gate-back"
          type="button"
          aria-label="Volver"
          (click)="stepBack.emit()"
        >
          <nx-icon name="back" [size]="22" />
        </button>
      }
      <div class="gate-content">
        @if (icon(); as name) {
          <header class="gate-heading">
            <span class="emblem" [class]="tone()"><nx-icon [name]="name" [size]="30" /></span>
            <div>
              <h1 tabindex="-1">{{ heading() }}</h1>
              @if (detail()) {
                <p>{{ detail() }}</p>
              }
            </div>
          </header>
        } @else {
          <header class="brand">
            <span class="logo large"><nx-icon name="logo" [size]="38" [weight]="2.5" /></span>
            <div class="brand-title">
              <h1 tabindex="-1">{{ heading() }}</h1>
              @if (version()) {
                <span class="version">{{ version() }}</span>
              }
            </div>
          </header>
        }
        <ng-content />
      </div>
      <ng-content select="[aside]" />
    </main>
  `,
})
export class Gate {
  readonly heading = input.required<string>();
  readonly detail = input<string>();
  readonly version = input<string>();
  readonly icon = input<IconName>();
  readonly tone = input<'accent' | 'ok' | 'wait'>('accent');
  readonly back = input<string>();
  readonly stepped = input(false);
  readonly stepBack = output<void>();
}
