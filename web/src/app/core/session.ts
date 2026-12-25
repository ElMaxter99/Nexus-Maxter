import { effect, Injectable, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Accounts } from './accounts';
import { Api, ApiProblem } from './api';
import { Connection } from './connection';
import { Copies } from './copies';
import { displayName } from './text';
import { Toasts } from './toasts';

export type Role = 'user' | 'superadmin';
export type FactorMethod = 'app' | 'email' | 'recovery';
export type Stage = 'secondFactor' | 'setup' | 'newPassword' | 'changePassword' | 'active';

export type Session = {
  stage: Stage;
  user: { username: string; email: string | null; role: Role };
  methods?: FactorMethod[];
  missing?: { password: boolean; secondFactor: boolean };
  emailVerified?: boolean;
};

const QUICK_ANSWER = 5_000;

@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly connection = inject(Connection);
  private readonly copies = inject(Copies);
  private readonly accounts = inject(Accounts);
  private readonly toasts = inject(Toasts);
  private readonly state = signal<Session | null>(null);
  private loading?: Promise<Session | null>;

  readonly current = this.state.asReadonly();
  readonly unreachable = signal(false);
  readonly endedElsewhere = signal(false);
  /** Where someone wanted to go before having to sign in. */
  readonly resumeAt = signal<string | null>(null);

  constructor() {
    effect(() => {
      const chosen = this.accounts.current();
      untracked(() => void this.follow(chosen));
    });
  }

  load() {
    this.loading ??= this.read();
    return this.loading;
  }

  async refresh() {
    this.loading = this.read();
    return this.loading;
  }

  async enter() {
    const settingUp = this.current()?.stage === 'setup';
    const known = this.accounts.known().map(({ username }) => username);
    const cameFrom = this.accounts.cameFrom();
    const session = await this.refresh();
    this.endedElsewhere.set(false);
    if (this.unreachable()) throw new ApiProblem('offline');
    const connecting = settingUp && session?.stage === 'active' && session.user.role === 'user';
    const resumeAt = session?.stage === 'active' ? this.resumeAt() : null;
    const adding = cameFrom !== null && session?.stage === 'active';
    const place = adding ? this.accounts.placeOf(session.user.username) : undefined;
    await this.router.navigateByUrl(
      resumeAt ?? (connecting ? '/connections' : (place ?? homeOf(session))),
    );
    if (!adding) return;
    this.accounts.stopAdding();
    this.greet(session, known.includes(session.user.username) ? 'known' : 'added');
  }

  async leave() {
    await this.api.delete('/auth/session');
    await this.leaveBehind(this.current()?.user.username);
  }

  async leaveAll() {
    await this.api.delete('/auth/accounts');
    this.accounts.forgetAll();
    await this.leaveBehind();
  }

  /** Changes to another account that is already open on this device. */
  async switchTo(username: string, place = this.accounts.placeOf(username)) {
    this.accounts.leavePlace(this.router.url);
    await this.api.post('/auth/accounts/switch', { username });
    if (!(await this.arrive(place))) await this.router.navigateByUrl('/login');
  }

  /** Gives up on an account that was being added and returns to the one that was open. */
  async abandon() {
    await this.api.delete('/auth/session');
    await this.refresh();
  }

  /** The server no longer accepts the session, as when it is closed from another device. */
  async forget() {
    const isOver = this.accounts.others(this.current()?.user.username).length === 0;
    this.clear();
    if (!isOver && (await this.arrive())) return;
    this.endedElsewhere.set(true);
    await this.router.navigateByUrl('/login');
  }

  /** Tells whether Nexus answers and the session is still open. */
  async check() {
    try {
      const session = await this.api.probe<Session>('/auth/session', QUICK_ANSWER);
      return session.stage === 'active';
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') {
        this.connection.reach();
        await this.forget();
      } else if (isOffline(error)) this.connection.lose();
      return false;
    }
  }

  clear() {
    this.copies.clear();
    this.state.set(null);
    this.loading = Promise.resolve(null);
  }

  private async leaveBehind(username?: string) {
    if (username) this.accounts.forget(username);
    const isOver = this.accounts.others(username).length === 0;
    this.clear();
    if (!isOver && (await this.arrive())) return;
    await this.router.navigateByUrl('/login');
  }

  /** Leaves the page of the previous account before showing anything of the next one. */
  private async arrive(place?: string) {
    await this.router.navigateByUrl('/switching', { skipLocationChange: true });
    const session = await this.refresh();
    if (session?.stage !== 'active') return false;
    const chosen = place ?? this.accounts.placeOf(session.user.username);
    await this.router.navigateByUrl(chosen ?? homeOf(session));
    this.greet(session, 'known');
    return true;
  }

  private greet({ user }: Session, account: 'known' | 'added') {
    const name = displayName(user.username);
    this.toasts.greet(account === 'known' ? `Estás en ${name}` : `${name} añadida`, user);
  }

  /** Another tab changed of account, and the session is the same for all of them. */
  private async follow(chosen: string | undefined) {
    const session = this.state();
    if (!chosen || session?.stage !== 'active' || session.user.username === chosen) return;
    if (!(await this.arrive())) await this.router.navigateByUrl('/login');
  }

  private async read() {
    try {
      const waits = this.copies.owner() ? QUICK_ANSWER : undefined;
      const session = await this.api.probe<Session>('/auth/session', waits);
      this.state.set(session);
      if (session.stage === 'active') this.accounts.enter(session.user);
      this.copies.keepFor(session);
      this.connection.reach();
      this.unreachable.set(false);
    } catch (error) {
      if (isOffline(error)) {
        this.connection.lose();
        this.state.set(this.remembered());
      } else {
        this.connection.reach();
        this.state.set(null);
        if (error instanceof ApiProblem && error.code === 'signedOut') this.copies.clear();
      }
      this.unreachable.set(!(error instanceof ApiProblem && error.code === 'signedOut'));
    }
    return this.state();
  }

  private remembered(): Session | null {
    const username = this.copies.owner();
    return username ? { stage: 'active', user: { username, email: null, role: 'user' } } : null;
  }
}

const isOffline = (error: unknown) => error instanceof ApiProblem && error.code === 'offline';

export function homeOf(session: Session | null) {
  switch (session?.stage) {
    case 'secondFactor':
      return '/second-factor';
    case 'newPassword':
      return '/new-password';
    case 'changePassword':
      return '/change-password';
    case 'setup':
      if (session.missing?.password) return '/setup/password';
      return session.emailVerified && session.user.role === 'user'
        ? '/setup/second-factor'
        : '/setup/app';
    case 'active':
      return session.user.role === 'superadmin' ? '/users' : '/projects';
    default:
      return '/login';
  }
}
