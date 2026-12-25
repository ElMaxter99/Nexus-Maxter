import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Account } from '../core/accounts';
import { Avatar } from '../ui/avatar';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';

@Component({
  selector: 'nx-gate',
  imports: [Avatar, Icon, RouterLink],
  template: `
    <main class="gate">
      @if (back(); as link) {
        <a class="icon-button gate-back" [routerLink]="link" aria-label="Volver">
          <nx-icon name="back" [size]="22" />
        </a>
      } @else if (stepped()) {
        <button
          class="icon-button gate-back"
          [class.labelled]="compact()"
          type="button"
          aria-label="Volver"
          (click)="stepBack.emit()"
        >
          <nx-icon name="back" [size]="22" />
          @if (compact()) {
            <span class="wide-only">Volver</span>
          }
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
        } @else if (account(); as known) {
          <header class="gate-heading returning">
            <nx-avatar [account]="known" [size]="64" />
            <div>
              <h1 tabindex="-1">{{ heading() }}</h1>
              <p>{{ known.email ?? known.username }}</p>
            </div>
          </header>
        } @else {
          <header class="brand" [class.compact]="compact()">
            <span class="logo large">
              <nx-icon name="logo" [size]="compact() ? 33 : 38" [weight]="2.5" />
            </span>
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
  readonly account = input<Account>();
  readonly compact = input(false);
  readonly back = input<string>();
  readonly stepped = input(false);
  readonly stepBack = output<void>();
}
