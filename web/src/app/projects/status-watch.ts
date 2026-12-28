import { DestroyRef, effect, Injectable, inject, signal, untracked } from '@angular/core';
import { isActive, type UsualDurations } from '../ci/ci';
import { Api, ApiProblem } from '../core/api';
import { Connection } from '../core/connection';
import { SessionStore } from '../core/session';
import { poll } from '../deploy/poll';
import { type KnownCi, type Ongoing, type RequiredCi, usualKey } from './status';

const WHILE_DEPLOYING = 3_000;
const WHILE_WAITING = 10_000;
const WHILE_FREE = 30_000;
const WHILE_CI_RUNS = 15_000;
const WHILE_CI_RESTS = 60_000;
const MISSES_ALLOWED = 3;

type Reading = 'ongoing' | 'ci';
/** The components whose deployments have started or ended. */
type Listener = (componentIds: string[]) => void;

/** Knows what a project or a component is doing, whoever started it. */
@Injectable()
export class StatusWatch {
  private readonly api = inject(Api);
  private readonly connection = inject(Connection);
  private readonly session = inject(SessionStore);
  private readonly misses = { ongoing: 0, ci: 0 };
  private readonly failures = signal<ReadonlySet<Reading>>(new Set());
  private readonly asked = new Set<string>();
  private path = '';
  private changed: Listener = () => {};

  readonly now = signal(Date.now());
  readonly ongoing = signal<Ongoing[] | undefined>(undefined);
  readonly ci = signal<RequiredCi[] | undefined>(undefined);
  readonly usual = signal<Partial<Record<string, number | null>>>({});
  readonly failed = this.failures.asReadonly();

  private readonly scheduleOngoing = poll(
    () => this.readOngoing(),
    () => {
      const ongoing = this.ongoing() ?? [];
      if (ongoing.some(({ status }) => status === 'running')) return WHILE_DEPLOYING;
      return this.failed().has('ongoing') || ongoing.length > 0 ? WHILE_WAITING : WHILE_FREE;
    },
  );
  private readonly scheduleCi = poll(
    () => this.readCi(),
    () => {
      const isRunning = this.ci()?.some((ci) => ci.status !== 'unknown' && isActive(ci));
      return isRunning || this.failed().has('ci') ? WHILE_CI_RUNS : WHILE_CI_RESTS;
    },
  );

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 1_000);
    const returning = () => {
      if (!document.hidden && this.path) void this.refresh();
    };
    document.addEventListener('visibilitychange', returning);
    effect(() => {
      if (!this.connection.away()) untracked(returning);
    });
    inject(DestroyRef).onDestroy(() => {
      this.path = '';
      clearInterval(clock);
      document.removeEventListener('visibilitychange', returning);
    });
  }

  follow(path: string, changed: Listener) {
    this.path = path;
    this.changed = changed;
    this.ongoing.set(undefined);
    this.ci.set(undefined);
    this.failures.set(new Set());
    void untracked(() => this.refresh());
  }

  async refresh() {
    await Promise.all([
      this.readOngoing().then(this.scheduleOngoing),
      this.readCi().then(this.scheduleCi),
    ]);
  }

  private async readOngoing() {
    const found = await this.read<Ongoing[]>('ongoing', 'activity');
    if (!found) return;
    const before = this.ongoing();
    this.ongoing.set(found);
    const moved = before ? changedBetween(before, found) : [];
    if (moved.length === 0) return;
    this.changed(moved);
    await this.readCi();
  }

  private async readCi() {
    const found = await this.read<RequiredCi[]>('ci', 'ci');
    if (!found) return;
    this.ci.set(found);
    for (const ci of found) {
      if (ci.status !== 'unknown' && isActive(ci)) void this.askUsual(ci);
    }
  }

  private async read<Answer>(reading: Reading, end: string) {
    const { path } = this;
    if (!path || this.connection.away()) return undefined;
    try {
      const answer = await this.api.get<Answer>(`${path}/${end}`);
      if (path !== this.path) return undefined;
      this.misses[reading] = 0;
      this.mark(reading, false);
      this.now.set(Date.now());
      return answer;
    } catch (error) {
      if (path !== this.path) return undefined;
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else if (!this[reading]() || ++this.misses[reading] >= MISSES_ALLOWED) {
        this.mark(reading, true);
      }
      return undefined;
    }
  }

  private mark(reading: Reading, hasFailed: boolean) {
    if (this.failures().has(reading) === hasFailed) return;
    this.failures.update((failures) => {
      const others = [...failures].filter((one) => one !== reading);
      return new Set(hasFailed ? [...others, reading] : others);
    });
  }

  private async askUsual(ci: KnownCi) {
    const key = usualKey(ci);
    if (this.asked.has(key)) return;
    this.asked.add(key);
    const { total } = await this.api
      .get<UsualDurations>(`/components/${ci.componentId}/version/ci/usual?commit=${ci.commit}`)
      .catch(() => ({ total: null }));
    this.usual.update((usual) => ({ ...usual, [key]: total }));
  }
}

function changedBetween(before: Ongoing[], after: Ongoing[]) {
  const keyOf = (one: Ongoing) =>
    one.status === 'unknown'
      ? one.componentId
      : [one.componentId, one.id, one.environment, one.status].join(' ');
  const [old, current] = [before.map(keyOf), after.map(keyOf)];
  const moved = [
    ...before.filter((one) => !current.includes(keyOf(one))),
    ...after.filter((one) => !old.includes(keyOf(one))),
  ];
  return [...new Set(moved.map(({ componentId }) => componentId))];
}
