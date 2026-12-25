import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from './api';
import { Connection } from './connection';
import { Copies } from './copies';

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
  private readonly state = signal<Session | null>(null);
  private loading?: Promise<Session | null>;

  readonly current = this.state.asReadonly();
  readonly unreachable = signal(false);
  readonly endedElsewhere = signal(false);
  /** Where someone wanted to go before having to sign in. */
  readonly resumeAt = signal<string | null>(null);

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
    const session = await this.refresh();
    this.endedElsewhere.set(false);
    if (this.unreachable()) throw new ApiProblem('offline');
    const connecting = settingUp && session?.stage === 'active' && session.user.role === 'user';
    const resumeAt = session?.stage === 'active' ? this.resumeAt() : null;
    await this.router.navigateByUrl(resumeAt ?? (connecting ? '/connections' : homeOf(session)));
  }

  async leave() {
    await this.api.delete('/auth/session');
    this.clear();
    await this.router.navigateByUrl('/login');
  }

  /** The server no longer accepts the session, as when it is closed from another device. */
  async forget() {
    this.endedElsewhere.set(true);
    this.clear();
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

  private async read() {
    try {
      const waits = this.copies.owner() ? QUICK_ANSWER : undefined;
      const session = await this.api.probe<Session>('/auth/session', waits);
      this.state.set(session);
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
