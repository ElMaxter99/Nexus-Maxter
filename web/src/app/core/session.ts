import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from './api';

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

@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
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

  clear() {
    this.state.set(null);
    this.loading = Promise.resolve(null);
  }

  private async read() {
    try {
      this.state.set(await this.api.get<Session>('/auth/session'));
      this.unreachable.set(false);
    } catch (error) {
      this.state.set(null);
      this.unreachable.set(!(error instanceof ApiProblem && error.code === 'signedOut'));
    }
    return this.state();
  }
}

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
