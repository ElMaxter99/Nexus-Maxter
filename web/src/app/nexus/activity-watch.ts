import { computed, DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { isActive, type UsualDurations } from '../ci/ci';
import { Api, ApiProblem } from '../core/api';
import { SessionStore } from '../core/session';
import { poll } from '../deploy/poll';
import type { Activity } from './activity';
import type { NexusDeployment } from './nexus';
import { deployedAddress, goAfterDeploying } from './reload';

const WHILE_DEPLOYING = 3_000;
const WHILE_BUSY = 10_000;
const WHILE_FREE = 30_000;
/** Nexus may miss some answers while it is being replaced. */
const MISSES_ALLOWED = 3;

/** Knows what Nexus is doing, even when it was started from another device. */
@Injectable()
export class ActivityWatch {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly router = inject(Router);
  private readonly leaveFor = inject(goAfterDeploying);
  private readonly known = signal<Activity | undefined>(undefined);
  private misses = 0;
  private reading: Promise<void> | undefined;
  private stopped = false;

  readonly now = signal(Date.now());
  readonly failed = signal(false);
  readonly usualCi = signal<number | null>(null);
  readonly activity = this.known.asReadonly();
  readonly isDeploying = computed(() => !!this.known()?.deployment);
  /** The last commit of master, which changes what a version would have. */
  readonly commit = computed(() => this.known()?.ci?.commit);

  private readonly schedule = poll(
    () => this.read(),
    () => {
      const { deployment, ci } = this.known() ?? {};
      if (deployment) return WHILE_DEPLOYING;
      return this.failed() || (ci && isActive(ci)) ? WHILE_BUSY : WHILE_FREE;
    },
  );

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 1_000);
    const returning = () => {
      if (!document.hidden) void this.refresh();
    };
    document.addEventListener('visibilitychange', returning);
    inject(DestroyRef).onDestroy(() => {
      this.stopped = true;
      clearInterval(clock);
      document.removeEventListener('visibilitychange', returning);
    });
    void Promise.resolve().then(returning);
  }

  async refresh() {
    await this.read();
    this.schedule();
  }

  private read() {
    this.reading ??= this.load().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  private async load() {
    try {
      const before = this.known()?.deployment;
      const activity = await this.api.get<Activity>('/admin/nexus/activity');
      if (this.stopped) return;
      if (before && before.id !== activity.deployment?.id && !(await this.hasEnded(before.id)))
        return;
      this.known.set(activity);
      this.misses = 0;
      this.failed.set(false);
      if (activity.ci && isActive(activity.ci) && !this.usualCi()) void this.loadUsual();
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else if (!this.known() || ++this.misses >= MISSES_ALLOWED) this.failed.set(true);
    }
  }

  /** Goes where its end is told, because the page still open belongs to the version replaced. */
  private async hasEnded(id: string) {
    const ended = await this.api.get<NexusDeployment>(`/admin/nexus/deployments/${id}`);
    if (this.stopped || ended.status === 'running') return false;
    if (ended.status === 'succeeded') await this.leaveFor(deployedAddress(ended, 'deployed'));
    else await this.router.navigate(['/nexus/deployments', id]);
    return true;
  }

  private async loadUsual() {
    const { total } = await this.api
      .get<UsualDurations>('/admin/nexus/ci/usual')
      .catch(() => ({ total: null }));
    this.usualCi.set(total);
  }
}
