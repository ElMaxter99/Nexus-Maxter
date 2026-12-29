import { computed, DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { poll } from '../deploy/poll';
import {
  type Ci,
  type CiRun,
  expectedTime,
  hasEnded,
  isActive,
  progressOf,
  retryableJobs,
  type UsualDurations,
} from './ci';

const RECHECK_EVERY = 10_000;
const RECHECK_SOON_EVERY = 3_000;
const CHECKS_AFTER_RETRYING = 10;

/** All of it, only what did not pass or a single job. */
export type Repeat = 'all' | 'unfinished' | { id: string; name: string };

export type OtherCi = CiRun & { cut: 'no' | 'cutting' | 'cut' };

/** Follows the CI of a commit and the others that are running. */
@Injectable()
export class CiWatch {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  private path = '';
  private commit = '';
  private changed: () => Promise<unknown> = async () => {};
  private settled: (run: CiRun | null) => boolean = () => true;

  private readonly ci = signal<Ci | undefined>(undefined);
  private readonly cutting = signal<Record<string, CiRun>>({});
  private readonly retrying = signal<Record<string, { what: string; checks: number }>>({});

  readonly now = signal(Date.now());
  readonly failed = signal(false);
  readonly usual = signal<UsualDurations>({ total: null, jobs: {}, steps: {} });
  readonly loaded = computed(() => !!this.ci());
  readonly current = computed(() => this.ci()?.current ?? null);
  readonly view = computed(() => {
    const run = this.current();
    if (!run) return null;
    return {
      ...run,
      progress: progressOf(run, expectedTime(run, this.usual()), this.now()),
      unfinished: retryableJobs(run).length,
    };
  });
  private readonly active = computed(() => {
    const { current, others = [] } = this.ci() ?? {};
    const runs = current ? [current, ...others] : others;
    return new Set(runs.filter(isActive).map(({ id }) => id));
  });
  readonly others = computed<OtherCi[]>(() => {
    const cutting = this.cutting();
    const own = this.current()?.id;
    const active = (this.ci()?.others ?? []).map(
      (run): OtherCi => ({ ...run, cut: cutting[run.id] ? 'cutting' : 'no' }),
    );
    const gone = Object.values(cutting)
      .filter(({ id }) => id !== own && !this.active().has(id))
      .map((run): OtherCi => ({ ...run, cut: 'cut' }));
    return [...active, ...gone];
  });

  private readonly schedule = poll(
    () => this.load(),
    () => {
      if (!this.commit) return null;
      const current = this.current();
      const isChanging =
        Object.keys(this.retrying()).length > 0 ||
        Object.keys(this.cutting()).some((id) => this.active().has(id));
      if (isChanging) return RECHECK_SOON_EVERY;
      const isOver = (current ? hasEnded(current) : this.failed()) && this.settled(current);
      return isOver && this.active().size === 0 ? null : RECHECK_EVERY;
    },
  );

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 1_000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }

  /** `settled` tells if the page already knows how the run is, or that it ended when there is none, and `changed` makes it look again. */
  async follow(
    path: string,
    commit: string,
    settled: (run: CiRun | null) => boolean,
    changed: () => Promise<unknown>,
  ) {
    this.settled = settled;
    this.changed = changed;
    if (path === this.path && commit === this.commit) return;
    this.path = path;
    this.commit = commit;
    this.ci.set(undefined);
    void this.loadUsual();
    await this.refresh();
  }

  stop() {
    this.commit = '';
    this.ci.set(undefined);
  }

  isCutting = (id: string) => !!this.cutting()[id];
  isRetrying = (id: string) => id in this.retrying();
  /** The job or the scope that is being repeated. */
  repeating = (id: string) => this.retrying()[id]?.what;

  async cut(run: CiRun) {
    this.cutting.update((runs) => ({ ...runs, [run.id]: run }));
    try {
      const done = await this.confirmation.guard(() =>
        this.api.post(`${this.path}/${run.id}/cancel`),
      );
      if (done === cancelled) this.forget(run.id);
    } catch {
      this.forget(run.id);
      this.toasts.show('GitHub no ha cortado la CI', 'bad');
    }
    await this.refresh();
  }

  async retry(run: CiRun, repeat: Repeat = 'all') {
    const path = `${this.path}/${run.id}`;
    const job = typeof repeat === 'string' ? undefined : repeat;
    const what = typeof repeat === 'string' ? repeat : repeat.id;
    this.retrying.update((runs) => ({
      ...runs,
      [run.id]: { what, checks: CHECKS_AFTER_RETRYING },
    }));
    try {
      const done = await this.confirmation.guard(() =>
        job
          ? this.api.post(`${path}/jobs/${job.id}/retry`)
          : this.api.post(`${path}/retry`, { scope: repeat }),
      );
      if (done === cancelled) this.stopRetrying(run.id);
    } catch {
      this.stopRetrying(run.id);
      this.toasts.show(`GitHub no ha repetido ${job?.name ?? 'la CI'}`, 'bad');
    }
    await this.refresh();
  }

  private async refresh() {
    await this.load();
    this.schedule();
  }

  private async load() {
    const { commit } = this;
    if (!commit) return;
    try {
      const ci = await this.api.get<Ci>(`${this.path}?commit=${commit}`);
      if (commit !== this.commit) return;
      this.now.set(Date.now());
      this.ci.set(ci);
      this.failed.set(false);
    } catch {
      if (commit !== this.commit) return;
      this.failed.set(true);
    }
    this.settle();
    const run = this.current();
    if ((run || this.failed()) && !this.settled(run)) await this.changed();
  }

  private async loadUsual() {
    const { path, commit } = this;
    try {
      const usual = await this.api.get<UsualDurations>(`${path}/usual?commit=${commit}`);
      if (commit === this.commit) this.usual.set(usual);
    } catch {}
  }

  /** GitHub takes a moment to cut or repeat what it has accepted. */
  private settle() {
    const active = this.active();
    const run = this.current();
    if (run && !active.has(run.id)) this.forget(run.id);
    for (const [id, { what, checks }] of Object.entries(this.retrying())) {
      const isBack = active.has(id) || (run?.id === id && !hasEnded(run));
      if (isBack) this.forget(id);
      if (isBack || checks === 0) this.stopRetrying(id);
      else this.retrying.update((runs) => ({ ...runs, [id]: { what, checks: checks - 1 } }));
    }
  }

  private stopRetrying(id: string) {
    this.retrying.update(({ [id]: _, ...runs }) => runs);
  }

  private forget(id: string) {
    this.cutting.update(({ [id]: _, ...runs }) => runs);
  }
}
