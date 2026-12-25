import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Accounts } from '../core/accounts';
import { ApiProblem } from '../core/api';
import { SessionStore } from '../core/session';
import { displayName, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Avatar } from '../ui/avatar';
import { Icon } from '../ui/icon';

@Component({
  host: { class: 'other-account' },
  imports: [Avatar, Icon, Page, RouterLink],
  template: `
    <nx-page heading="Otra cuenta">
      @if (session.current()?.user; as user) {
        @if (owner(); as account) {
          <div class="account-exchange">
            <span class="avatars">
              <nx-avatar [account]="user" [size]="52" />
              <nx-icon name="swap" [size]="24" />
              <nx-avatar [account]="account" [size]="52" />
            </span>
            <h2>Esta página es de {{ displayName(account.username) }}</h2>
            <div class="stack tight">
              <button class="button primary wide" type="button" [disabled]="busy()" (click)="open()">
                Abrir con {{ displayName(account.username) }}
              </button>
              <a class="button ghost wide" routerLink="/">Seguir en {{ displayName(user.username) }}</a>
            </div>
          </div>
        }
      }
    </nx-page>
  `,
})
export class OtherAccount {
  readonly to = input('/');
  private readonly accounts = inject(Accounts);
  private readonly toasts = inject(Toasts);
  protected readonly session = inject(SessionStore);
  protected readonly displayName = displayName;
  protected readonly busy = signal(false);
  protected readonly owner = computed(() =>
    this.accounts.others().find(({ role }) => role !== this.session.current()?.user.role),
  );

  protected async open() {
    const account = this.owner();
    if (!account) return;
    this.busy.set(true);
    try {
      await this.session.switchTo(account.username, this.to());
    } catch (error) {
      this.busy.set(false);
      if (error instanceof ApiProblem && error.code === 'notFound') {
        this.accounts.leavePlace(this.to(), account.username);
        await this.accounts.add(account.username);
      } else this.toasts.show(problemText(error), 'bad');
    }
  }
}
