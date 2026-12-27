import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { type FailedCheck, groupFailures } from './failed-checks';

@Component({
  selector: 'nx-check-failures',
  imports: [NeedsConnection, Icon, Note, RouterLink],
  template: `
    @for (group of groups(); track group.text + group.detail) {
      <nx-note [kind]="kind()" icon="warning">
        @if (group.detail) {
          <span class="label-main">{{ group.text }}</span>
          <span class="label-sub">{{ group.detail }}</span>
        } @else {
          {{ group.text }}
        }
        @if (group.open) {
          <a action class="button" [routerLink]="['/components', group.open]" [attr.aria-label]="'Ver ' + group.text">Ver</a>
        } @else {
          <button nxNeedsConnection action class="button" type="button" [disabled]="busy()" (click)="retry.emit(group.ids)">
            @if (busy()) {
              <nx-icon name="spinner" [size]="18" />
            }
            Reintentar
          </button>
        }
      </nx-note>
    }
  `,
})
export class CheckFailures {
  readonly checks = input.required<FailedCheck[]>();
  readonly kind = input<'bad' | 'wait'>('bad');
  readonly busy = input(false);
  readonly retry = output<string[]>();
  protected readonly groups = computed(() => groupFailures(this.checks()));
}
