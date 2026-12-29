import { Component, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccountButton } from '../accounts/account-button';
import { Icon } from '../ui/icon';
import { Chrome } from './chrome';
import { ConnectionStrip } from './connection-strip';

export type BackLink = { path: string; label: string; query?: Record<string, string> };

@Component({
  selector: 'nx-page',
  imports: [AccountButton, ConnectionStrip, Icon, RouterLink],
  template: `
    <div class="page" [class.form]="form()" [class.open]="form() === 'open'">
      <header class="page-header" [class.with-back]="back() || close()">
        @if (back(); as link) {
          <a class="icon-button back" [routerLink]="link.path" [queryParams]="link.query" aria-label="Volver">
            <nx-icon name="back" [size]="22" />
          </a>
        } @else if (close()) {
          <a class="icon-button back" [routerLink]="close()" aria-label="Cerrar">
            <nx-icon name="close" [size]="22" />
          </a>
        }
        <div class="page-title">
          @if (back(); as link) {
            <a class="crumb" [routerLink]="link.path" [queryParams]="link.query">{{ link.label }}</a>
          }
          <div class="page-heading">
            <h1 tabindex="-1">
              @if (phoneHeading(); as shorter) {
                <span class="phone-only">{{ shorter }}</span>
                <span class="wide-only">{{ heading() }}</span>
              } @else {
                {{ heading() }}
              }
            </h1>
            <ng-content select="[mark]" />
          </div>
        </div>
        <ng-content select="[action]" />
        @if (!back() && !close() && !task()) {
          <nx-account-button class="phone-only" />
        }
      </header>
      <div class="page-body">
        <nx-connection-strip />
        <ng-content />
      </div>
      <div class="foot"><ng-content select="[foot]" /></div>
    </div>
  `,
})
export class Page {
  readonly heading = input.required<string>();
  /** On a phone there is no crumb to say where the page belongs. */
  readonly phoneHeading = input<string>();
  readonly back = input<BackLink>();
  readonly close = input<string>();
  /** An open form lays its cards on the page instead of being a card itself. */
  readonly form = input<boolean | 'open'>(false);
  readonly task = input(false);

  constructor() {
    const chrome = inject(Chrome);
    effect((onCleanup) => {
      chrome.focusedTask.set(this.task());
      onCleanup(() => chrome.focusedTask.set(false));
    });
  }
}
