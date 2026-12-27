import { Component, computed, inject, input, output, signal } from '@angular/core';
import { type Account, Accounts } from '../core/accounts';
import { ApiProblem } from '../core/api';
import { Connection } from '../core/connection';
import { SessionStore } from '../core/session';
import { displayName } from '../core/text';
import { Avatar } from '../ui/avatar';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { roleNames } from './role-names';

/** The accounts of this device, to change to another one or, while editing, to remove it. */
@Component({
  selector: 'nx-account-list',
  imports: [Avatar, Badge, Icon, Note],
  template: `
    @if (connection.away()) {
      <nx-note kind="plain" icon="offline">Sin conexión</nx-note>
    } @else if (failed()) {
      <nx-note kind="bad">No se ha podido cambiar</nx-note>
    }
    <ul class="accounts" [class.list]="card()" [attr.aria-busy]="loading() || null">
      @for (account of accounts.known(); track account.username) {
        @let state = accounts.stateOf(account);
        @let name = displayName(account.username);
        <li>
          @if (state === 'current') {
            <div class="account" aria-current="true">
              <nx-avatar [account]="account" />
              <span class="lines">
                <span class="label-main">{{ name }}</span>
                <span class="label-sub">{{ roleNames[account.role] }}</span>
              </span>
              <nx-badge kind="ok">Esta</nx-badge>
            </div>
          } @else if (state === 'unknown' && loading()) {
            <div class="account">
              <span class="skeleton avatar"></span>
              <span class="lines">
                <span class="skeleton name"></span>
                <span class="skeleton detail"></span>
              </span>
              <span class="skeleton action"></span>
            </div>
          } @else if (editing()) {
            <div class="account">
              <nx-avatar [account]="account" />
              <span class="lines">
                <span class="label-main">{{ name }}</span>
                <span class="label-sub" [class.overdue]="state === 'expired'">
                  {{ state === 'expired' ? 'Sesión caducada' : roleNames[account.role] }}
                </span>
              </span>
              <button
                class="button ghost"
                type="button"
                [attr.aria-label]="'Quitar ' + name"
                (click)="removing.emit(account)"
              >
                Quitar
              </button>
            </div>
          } @else {
            @let changing = switching() === account.username;
            <button
              type="button"
              class="account"
              [disabled]="connection.away() || (switching() && !changing)"
              [attr.aria-busy]="changing || null"
              (click)="choose(account)"
            >
              <nx-avatar [account]="account" />
              <span class="lines">
                <span class="label-main">{{ name }}</span>
                @if (changing) {
                  <span class="label-sub">Cambiando</span>
                } @else if (state === 'expired') {
                  <span class="label-sub overdue">Sesión caducada</span>
                } @else {
                  <span class="label-sub">{{ roleNames[account.role] }}</span>
                }
              </span>
              @if (changing) {
                <nx-icon name="spinner" [weight]="2.25" />
              } @else if (state === 'expired') {
                <span class="account-action">Entrar</span>
              } @else {
                <span class="account-action primary">Cambiar</span>
              }
            </button>
          }
        </li>
      }
    </ul>
    <button
      class="button wide"
      type="button"
      [disabled]="loading() || !!switching() || connection.away()"
      (click)="add()"
    >
      <nx-icon name="plus" [size]="18" />
      Añadir cuenta
    </button>
  `,
})
export class AccountList {
  readonly card = input(false);
  readonly editing = input(false);
  readonly removing = output<Account>();
  /** Another account is taking over, or about to be added. */
  readonly left = output<void>();
  private readonly session = inject(SessionStore);
  protected readonly accounts = inject(Accounts);
  protected readonly connection = inject(Connection);
  protected readonly displayName = displayName;
  protected readonly roleNames = roleNames;
  protected readonly switching = signal<string | undefined>(undefined);
  protected readonly failed = signal(false);
  private readonly reading = signal(true);
  protected readonly loading = computed(
    () => this.reading() && this.accounts.others().length > 0 && !this.connection.away(),
  );

  constructor() {
    void this.load();
  }

  protected async choose(account: Account) {
    if (this.switching()) return;
    if (this.accounts.stateOf(account) === 'expired') {
      await this.add(account.username);
      return;
    }
    this.failed.set(false);
    this.switching.set(account.username);
    try {
      await this.session.switchTo(account.username);
      this.left.emit();
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'notFound') await this.load();
      else this.failed.set(true);
      this.switching.set(undefined);
    }
  }

  protected add(username?: string) {
    this.left.emit();
    return this.accounts.add(username);
  }

  /** Without an answer the accounts are still offered, and changing tells what goes wrong. */
  private async load() {
    await this.accounts.load().catch(() => undefined);
    this.reading.set(false);
  }
}
