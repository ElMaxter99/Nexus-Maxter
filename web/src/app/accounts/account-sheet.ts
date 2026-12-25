import { Component, computed, inject, output, signal } from '@angular/core';
import { type Account, Accounts } from '../core/accounts';
import { ApiProblem } from '../core/api';
import { Connection } from '../core/connection';
import { SessionStore } from '../core/session';
import { displayName } from '../core/text';
import { Avatar } from '../ui/avatar';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { roleNames } from './role-names';

@Component({
  selector: 'nx-account-sheet',
  imports: [Avatar, Dialog, Icon, Note],
  template: `
    <nx-dialog label="Cuentas" [floating]="true" (closed)="closed.emit()">
      <header class="sheet-head phone-only">
        <h2>Cuentas</h2>
        <button class="icon-button" type="button" aria-label="Cerrar" (click)="closed.emit()">
          <nx-icon name="close" />
        </button>
      </header>
      @if (connection.away()) {
        <nx-note kind="plain" icon="offline">Sin conexión</nx-note>
      } @else if (failed()) {
        <nx-note kind="bad">No se ha podido cambiar</nx-note>
      }
      <ul class="accounts" [attr.aria-busy]="loading() || null">
        @for (account of accounts.known(); track account.username) {
          @let state = accounts.stateOf(account);
          <li>
            @if (state === 'current') {
              <div class="account" aria-current="true">
                <nx-avatar [account]="account" />
                <span class="lines">
                  <span class="label-main">{{ displayName(account.username) }}</span>
                  <span class="label-sub">{{ roleNames[account.role] }}</span>
                </span>
                <nx-icon name="check" [weight]="2.25" />
                <span class="visually-hidden">Cuenta actual</span>
              </div>
            } @else if (state === 'unknown' && loading()) {
              <div class="account">
                <span class="skeleton avatar"></span>
                <span class="lines">
                  <span class="skeleton name"></span>
                  <span class="skeleton detail"></span>
                </span>
              </div>
            } @else {
              <button
                type="button"
                class="account"
                [class.chosen]="switching() === account.username"
                [disabled]="connection.away() || (switching() && switching() !== account.username)"
                [attr.aria-busy]="switching() === account.username || null"
                (click)="choose(account)"
              >
                <nx-avatar [account]="account" />
                <span class="lines">
                  <span class="label-main">{{ displayName(account.username) }}</span>
                  @if (switching() === account.username) {
                    <span class="label-sub">Cambiando</span>
                  } @else if (state === 'expired') {
                    <span class="label-sub overdue">Sesión caducada</span>
                  } @else {
                    <span class="label-sub">{{ roleNames[account.role] }}</span>
                  }
                </span>
                @if (switching() === account.username) {
                  <nx-icon name="spinner" [weight]="2.25" />
                } @else if (state === 'expired') {
                  <span class="enter">Entrar</span>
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
    </nx-dialog>
  `,
})
export class AccountSheet {
  readonly closed = output<void>();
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
      this.closed.emit();
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'notFound') await this.load();
      else this.failed.set(true);
      this.switching.set(undefined);
    }
  }

  protected add(username?: string) {
    this.closed.emit();
    return this.accounts.add(username);
  }

  /** Without an answer the accounts are still offered, and changing tells what goes wrong. */
  private async load() {
    await this.accounts.load().catch(() => undefined);
    this.reading.set(false);
  }
}
