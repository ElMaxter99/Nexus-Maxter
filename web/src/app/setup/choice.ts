import { Component, input, output } from '@angular/core';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';

@Component({
  selector: 'nx-choice',
  imports: [Icon],
  template: `
    <label class="option choice" [class.unavailable]="disabled()">
      <input
        type="radio"
        [name]="group()"
        [checked]="checked()"
        [disabled]="disabled()"
        (change)="chosen.emit()"
      />
      <span class="tile large">
        <nx-icon
          [name]="checked() && checkInTile() ? 'check' : icon()"
          [size]="21"
          [weight]="checked() && checkInTile() ? 2.25 : 1.75"
        />
      </span>
      <span class="lines">
        <span class="label-main">{{ label() }}</span>
        @if (detail()) {
          <span class="label-sub">
            @if (detailIcon(); as icon) {
              <nx-icon [name]="icon" [size]="12" [weight]="2" />
            }
            {{ detail() }}
          </span>
        }
      </span>
      @if (checked() && !checkInTile()) {
        <nx-icon class="chosen" name="check" [weight]="2.25" />
      }
    </label>
  `,
})
export class Choice {
  readonly group = input.required<string>();
  readonly label = input.required<string>();
  readonly icon = input.required<IconName>();
  readonly detail = input<string>();
  readonly detailIcon = input<IconName>();
  readonly checked = input(false);
  readonly disabled = input(false);
  readonly checkInTile = input(false);
  readonly chosen = output<void>();
}
