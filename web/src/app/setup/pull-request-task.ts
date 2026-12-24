import { computed, inject, signal } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import type { EnvironmentWorkflows, PullRequest, SetupRequest } from './setup';

type Phase = 'idle' | 'branch' | 'pullRequest' | 'finishing' | 'done';
type Result = { pullRequest: PullRequest | null; environments: EnvironmentWorkflows };

/** Each step can be repeated: GitHub keeps the branch and the PR that already exist. */
export class PullRequestTask {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly confirmation = inject(Confirmation);

  readonly phase = signal<Phase>('idle');
  readonly failure = signal<unknown>(undefined);
  readonly pullRequest = signal<PullRequest | null>(null);
  readonly started = computed(() => this.phase() !== 'idle');
  readonly running = computed(() => this.started() && this.phase() !== 'done' && !this.failure());

  readonly checks = computed(() => {
    const phase = this.phase();
    const current = this.failure() ? ('bad' as const) : ('run' as const);
    const branch = phase === 'branch' ? current : ('ok' as const);
    const pullRequest = phase === 'branch' ? 'todo' : phase === 'pullRequest' ? current : 'ok';
    return [
      { label: 'Secretos', state: 'ok' as const },
      { label: 'Rama', state: branch },
      { label: 'Archivos', state: branch === 'bad' ? ('todo' as const) : branch },
      { label: 'PR', state: pullRequest as 'todo' | 'run' | 'bad' | 'ok' },
    ];
  });

  async run(request: SetupRequest, finish?: (workflows: EnvironmentWorkflows) => Promise<unknown>) {
    this.failure.set(undefined);
    try {
      const branch = await this.confirmation.guard(() => this.createBranch(request));
      if (branch === cancelled) return;
      this.phase.set('pullRequest');
      const result = await this.api.post<Result>('/setup/pull-request', request);
      this.pullRequest.set(result.pullRequest);
      this.phase.set('finishing');
      await finish?.(result.environments);
      this.phase.set('done');
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else this.failure.set(error);
    }
  }

  private async createBranch(request: SetupRequest) {
    this.phase.set('branch');
    try {
      await this.api.post('/setup/branch', request);
    } catch (error) {
      const unconfirmed = error instanceof ApiProblem && error.code === 'confirmationRequired';
      if (unconfirmed) this.phase.set('idle');
      throw error;
    }
  }
}
