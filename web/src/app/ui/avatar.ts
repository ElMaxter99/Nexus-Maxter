import { Component, computed, input } from '@angular/core';
import type { Role } from '../core/session';

@Component({
  selector: 'nx-avatar',
  template: '{{ initial() }}',
  host: {
    class: 'avatar',
    'aria-hidden': 'true',
    '[class.admin]': "account().role === 'superadmin'",
    '[style.--size.px]': 'size()',
  },
})
export class Avatar {
  readonly account = input.required<{ username: string; role: Role }>();
  readonly size = input(40);
  protected readonly initial = computed(() => this.account().username.charAt(0).toUpperCase());
}
