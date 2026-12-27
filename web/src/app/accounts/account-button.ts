import { Component, computed, inject, input } from '@angular/core';
import { SessionStore } from '../core/session';
import { displayName } from '../core/text';
import { Chrome } from '../shell/chrome';
import { Avatar } from '../ui/avatar';
import { Icon } from '../ui/icon';
import { roleNames } from './role-names';

@Component({
  selector: 'nx-account-button',
  imports: [Avatar, Icon],
  template: `
    @if (user(); as account) {
      <button
        type="button"
        class="account-button"
        [class.named]="named()"
        aria-haspopup="dialog"
        [attr.aria-expanded]="chrome.choosingAccount()"
        (click)="chrome.choosingAccount.set(true)"
      >
        <nx-avatar [account]="account" [size]="named() ? 36 : 34" />
        <span class="visually-hidden">Cambiar de cuenta, ahora </span>
        @if (named()) {
          <span class="lines">
            <span class="label-main">{{ displayName(account.username) }}</span>
            <span class="label-sub">{{ roleNames[account.role] }}</span>
          </span>
        } @else {
          <span class="visually-hidden">{{ displayName(account.username) }}</span>
        }
        <nx-icon name="sort" [size]="18" [weight]="named() ? 1.75 : 2" />
      </button>
    }
  `,
})
export class AccountButton {
  readonly named = input(false);
  private readonly session = inject(SessionStore);
  protected readonly chrome = inject(Chrome);
  protected readonly displayName = displayName;
  protected readonly roleNames = roleNames;
  protected readonly user = computed(() => this.session.current()?.user);
}
