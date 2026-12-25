import { computed, Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from './api';
import type { Role } from './session';

const KEY = 'nexus.accounts';
const ADDING = 'nexus.adding-account';
export const ADD_ACCOUNT = '/accounts/add';

export type Account = { username: string; email: string | null; role: Role };
type Known = Account & { place?: string };
type Kept = { current?: string | undefined; accounts: Known[] };
export type AccountState = 'current' | 'open' | 'expired' | 'unknown';

const isPlace = (url: string) =>
  !/^\/(login|accounts|other-account|switching|approve|connect\/|account\/scan)/.test(url);

/** The accounts that have signed in on this device. The sessions themselves stay with the server. */
@Injectable({ providedIn: 'root' })
export class Accounts {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly kept = signal(read());
  private readonly open = signal<string[] | undefined>(undefined);
  private readonly adding = signal(sessionStorage.getItem(ADDING));

  readonly known = computed<Account[]>(() => this.kept().accounts);
  /** Where to go back to while an account is being added. */
  readonly cameFrom = this.adding.asReadonly();
  /** The account in use, which another tab may have changed. */
  readonly current = computed(() => this.kept().current);

  constructor() {
    window.addEventListener('storage', ({ key }) => {
      if (key === KEY) this.kept.set(read());
    });
  }

  others(username = this.current()) {
    return this.known().filter((account) => account.username !== username);
  }

  find(username: string | undefined) {
    return this.known().find((account) => account.username === username);
  }

  stateOf({ username }: Account): AccountState {
    if (username === this.current()) return 'current';
    const open = this.open();
    if (!open) return 'unknown';
    return open.includes(username) ? 'open' : 'expired';
  }

  async load() {
    const accounts = await this.api.get<Account[]>('/auth/accounts');
    this.open.set(accounts.map(({ username }) => username));
    const known = this.kept();
    const found = accounts.filter(({ username }) => !this.find(username));
    if (found.length) this.keep({ ...known, accounts: [...known.accounts, ...found] });
  }

  enter({ username, email, role }: Account) {
    const { accounts } = this.kept();
    const account = { username, email, role };
    this.keep({
      current: username,
      accounts: accounts.some((known) => known.username === username)
        ? accounts.map((known) => (known.username === username ? { ...known, ...account } : known))
        : [...accounts, account],
    });
  }

  leavePlace(url: string, username = this.current()) {
    if (!isPlace(url)) return;
    const { current, accounts } = this.kept();
    this.keep({
      current,
      accounts: accounts.map((known) =>
        known.username === username ? { ...known, place: url } : known,
      ),
    });
  }

  placeOf(username: string) {
    return this.kept().accounts.find((known) => known.username === username)?.place;
  }

  forget(username: string) {
    const { current, accounts } = this.kept();
    this.keep({
      current: current === username ? undefined : current,
      accounts: accounts.filter((known) => known.username !== username),
    });
  }

  forgetAll() {
    this.keep({ accounts: [] });
  }

  async remove(username: string) {
    await this.api.delete(`/auth/accounts/${encodeURIComponent(username)}`);
    this.forget(username);
  }

  /** Signs in again with a known account or, without one, with another. */
  add(username?: string) {
    const url = this.router.url;
    this.leavePlace(url);
    this.keepAdding(isPlace(url) ? url : '/');
    return this.router.navigate([ADD_ACCOUNT], { queryParams: username ? { user: username } : {} });
  }

  stopAdding() {
    this.keepAdding(null);
  }

  private keepAdding(url: string | null) {
    this.adding.set(url);
    if (url === null) sessionStorage.removeItem(ADDING);
    else sessionStorage.setItem(ADDING, url);
  }

  private keep(kept: Kept) {
    this.kept.set(kept);
    try {
      localStorage.setItem(KEY, JSON.stringify(kept));
    } catch {
      return;
    }
  }
}

function read(): Kept {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return kept ?? { accounts: [] };
  } catch {
    return { accounts: [] };
  }
}
