import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { type Option, SelectField } from '../ui/select-field';
import { Toggle } from '../ui/toggle';
import { ConfirmSchedule } from './confirm-schedule';
import { createPreview, NextTime } from './next-time';
import {
  type Action,
  actionNames,
  type Conditions,
  conditionNames,
  dayName,
  type EnvironmentName,
  fullDay,
  LATEST,
  type Level,
  levelNames,
  localDay,
  type Release,
  type Repetition,
  releaseName,
  repetitionName,
  repetitionNames,
  type Schedule,
  type ScheduleTarget,
  versionName,
} from './schedule';
import { ScheduleChanges } from './schedule-changes';

type Version = { commit: string; version: string | null; number?: number | null };

const BRANCH = 'branch';
const LAST = 'latest';
const DAY = 86_400_000;

@Component({
  imports: [
    ConfirmSchedule,
    Field,
    Icon,
    LoadError,
    NextTime,
    NgTemplateOutlet,
    Note,
    Page,
    RouterLink,
    Segments,
    SelectField,
    Toggle,
  ],
  template: `
    <form (submit)="$event.preventDefault(); submit()">
      <nx-page heading="Programar" [back]="back()" [task]="true">
        @if (data.value(); as data) {
          @if (data.targets.length === 0) {
            <div class="empty">
              <span class="emblem accent"><nx-icon name="package" [size]="32" /></span>
              <h2>Sin proyectos</h2>
            </div>
          } @else {
            @if (attempt.notice(); as notice) {
              <nx-note [kind]="notice.kind">{{ past() ? 'No se ha programado' : notice.text }}</nx-note>
            }
            <div class="columns">
              <div class="card fields">
                <nx-select-field
                  label="Componente"
                  [options]="targetOptions()"
                  [(value)]="componentId"
                  [disabled]="attempt.busy()"
                />
                @if (tagDeploys()) {
                  <div class="spread">
                    <span class="lines">
                      <span class="label-sub">Al crear el tag</span>
                      <span class="label-main">Despliega en PRO</span>
                    </span>
                    <a class="button ghost" [routerLink]="versionSettings()">Cambiar</a>
                  </div>
                }
                @if (actionOptions().length > 1) {
                  <nx-segments
                    titled
                    label="Qué"
                    [options]="actionOptions()"
                    [value]="action()"
                    (valueChange)="chosenAction.set($event); attempt.clear()"
                    [disabled]="attempt.busy()"
                  />
                }
                @if (creates()) {
                  <nx-segments
                    titled
                    label="Versión"
                    [options]="levels"
                    [(value)]="level"
                    [disabled]="attempt.busy()"
                  />
                } @else {
                <nx-segments
                  label="Entorno"
                  [options]="environmentOptions()"
                  [value]="environment()"
                  (valueChange)="chosenEnvironment.set($event)"
                  [disabled]="attempt.busy()"
                />
                @if (versions()) {
                  <nx-select-field
                    label="Versión"
                    [options]="releaseOptions()"
                    [value]="releaseKey()"
                    (valueChange)="chosenRelease.set($event)"
                    [disabled]="attempt.busy() || !releaseKey()"
                  />
                } @else {
                  <div class="select-field" aria-busy="true">
                    <span class="label">Versión</span>
                    <span class="skeleton control"></span>
                  </div>
                }
                }
                <div class="halves">
                  <nx-field
                    [label]="repeat() === 'once' ? 'Día' : 'Desde'"
                    kind="date"
                    [value]="date()"
                    (valueChange)="date.set($event); attempt.clear()"
                    [error]="past() ? 'Elige un día futuro' : undefined"
                    [disabled]="attempt.busy()"
                  />
                  @if (creates()) {
                    <ng-container [ngTemplateOutlet]="repetition" />
                  } @else {
                    <ng-container [ngTemplateOutlet]="hour" />
                  }
                </div>
                @if (creates()) {
                  <div class="halves">
                    <ng-container [ngTemplateOutlet]="hour" />
                    @if (apart()) {
                      <nx-field
                        label="Desplegar a las"
                        kind="time"
                        [value]="deployTime()"
                        (valueChange)="deployTime.set($event); attempt.clear()"
                        [error]="tooEarly() ? 'Después de las ' + time() : undefined"
                        [disabled]="attempt.busy()"
                      />
                    }
                  </div>
                } @else {
                  <ng-container [ngTemplateOutlet]="repetition" />
                }
                <ng-template #hour>
                  <nx-field
                    [label]="creates() && !tagDeploys() ? 'Crear a las' : 'Hora'"
                    kind="time"
                    [value]="time()"
                    (valueChange)="chosenTime.set($event); attempt.clear()"
                    [disabled]="attempt.busy()"
                  />
                </ng-template>
                <ng-template #repetition>
                  <nx-select-field
                    label="Repetir"
                    [options]="repetitions()"
                    [value]="repeat()"
                    (valueChange)="repeat.set($event); attempt.clear()"
                    [disabled]="attempt.busy()"
                  />
                </ng-template>
              </div>
              <section class="column">
                @if (timely()) {
                  <h2>Próxima vez</h2>
                  <nx-next-time
                    [moments]="moments()"
                    [creates]="creates()"
                    [deploys]="action() !== 'create'"
                  />
                }
                <h2>Solo si</h2>
                <ul class="list conditions">
                  @if (creates()) {
                    @for (condition of always; track condition) {
                      <li>
                        <span>{{ condition }}</span>
                        <nx-icon name="check" [size]="18" [weight]="2" />
                      </li>
                    }
                  }
                  @for (condition of conditions(); track condition) {
                    <li>
                      <nx-toggle
                        [label]="apart() && condition === 'requirePre' ? 'Antes en PRE' : names[condition]"
                        [checked]="required()[condition]"
                        (checkedChange)="require(condition, $event)"
                        [disabled]="attempt.busy()"
                      />
                    </li>
                  }
                </ul>
                <div class="actions wide-only">
                  <a class="button" [routerLink]="back().path">Cancelar</a>
                  <button class="button primary" type="submit" [disabled]="!ready()">
                    <nx-icon [name]="attempt.busy() ? 'spinner' : 'clock'" [size]="18" />
                    {{ attempt.busy() ? 'Programando' : 'Programar' }}
                  </button>
                </div>
              </section>
            </div>
          }
        } @else if (data.failure()) {
          <nx-load-error (retry)="data.load()" />
        } @else {
          <div class="columns" aria-busy="true">
            <span class="skeleton block"></span>
            <span class="skeleton half-block"></span>
          </div>
        }
        @if (data.value()?.targets?.length) {
          <button foot class="button primary phone-only" type="submit" [disabled]="!ready()">
            <nx-icon [name]="attempt.busy() ? 'spinner' : 'clock'" [size]="18" />
            {{ attempt.busy() ? 'Programando' : 'Programar' }}
          </button>
        }
      </nx-page>
    </form>
    @if (confirming()) {
      <nx-confirm-schedule
        [component]="target()?.name ?? ''"
        [deployed]="deployed()"
        [version]="newVersion()"
        [facts]="facts()"
        [date]="date()"
        [time]="time()"
        (closed)="confirming.set(false)"
        (confirmed)="save($event)"
      />
    }
  `,
})
export class ScheduleForm {
  private readonly api = inject(Api);
  private readonly changes = inject(ScheduleChanges);
  private readonly confirmation = inject(Confirmation);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);

  readonly id = input<string>();
  protected readonly back = computed(() => ({
    path: this.id() ? `/schedules/${this.id()}` : '/schedules',
    label: this.id() ? 'Programado' : 'Programados',
  }));
  protected readonly names = conditionNames;
  protected readonly levels = optionsOf(levelNames);
  protected readonly always = ['Hay cambios nuevos', 'Ensayo correcto'];
  protected readonly repetitions = computed(() =>
    optionsOf(repetitionNames).map(({ value }) => ({
      value,
      label: repetitionName({ repeat: value, date: this.date() }),
    })),
  );
  protected readonly attempt = new Attempt();
  protected readonly past = signal(false);
  protected readonly confirming = signal(false);

  protected readonly componentId = signal('');
  protected readonly chosenEnvironment = signal<EnvironmentName>('pro');
  protected readonly chosenRelease = signal<string | undefined>(undefined);
  protected readonly date = signal(localDay(new Date(Date.now() + DAY)));
  protected readonly chosenTime = signal<string | undefined>(undefined);
  protected readonly time = computed(
    () => this.chosenTime() ?? (this.creates() ? '08:00' : '03:00'),
  );
  protected readonly deployTime = signal('09:00');
  protected readonly chosenAction = signal<Action>('both');
  protected readonly level = signal<Level>('recommended');
  protected readonly repeat = signal<Repetition>('once');
  protected readonly required = signal<Conditions>({
    requireCi: true,
    requirePre: true,
    requireIdle: true,
    requireApproval: false,
  });

  private pinned: { place: string; version: Version } | undefined;
  protected readonly data = createLoader(async () => {
    const id = this.id();
    const [targets, schedule] = await Promise.all([
      this.api.get<ScheduleTarget[]>('/schedules/targets'),
      id ? this.api.get<Schedule>(`/schedules/${encodeURIComponent(id)}`) : undefined,
    ]);
    if (schedule) this.fill(schedule);
    else this.componentId.set(targets[0]?.id ?? '');
    return { targets };
  });

  protected readonly target = computed(() =>
    this.data.value()?.targets.find(({ id }) => id === this.componentId()),
  );
  protected readonly targetOptions = computed(() =>
    (this.data.value()?.targets ?? []).map(({ id, name }) => ({ value: id, label: name })),
  );
  protected readonly tagDeploys = computed(() => this.target()?.tagDeploys ?? null);
  protected readonly versionSettings = computed(
    () => `/components/${this.componentId()}/settings/versions`,
  );
  protected readonly actionOptions = computed(() => {
    const { tagDeploys = null, environments = [] } = this.target() ?? {};
    const deploy = environments.length > 0 ? (['deploy'] as const) : [];
    if (tagDeploys === null) return actionsOf(deploy);
    if (tagDeploys) return actionsOf(['both', ...deploy]);
    const toPro = environments.some(({ name }) => name === 'pro');
    return actionsOf(['create', ...deploy, ...(toPro ? (['both'] as const) : [])], {
      both: 'Las dos',
    });
  });
  protected readonly action = computed(() => {
    const actions = this.actionOptions().map(({ value }) => value);
    const chosen = this.chosenAction();
    return actions.includes(chosen) ? chosen : (actions[0] ?? 'deploy');
  });
  protected readonly creates = computed(() => this.action() !== 'deploy');
  /** The version and its deployment have a time of their own. */
  protected readonly apart = computed(() => this.action() === 'both' && !this.tagDeploys());
  protected readonly tooEarly = computed(
    () => this.apart() && !!this.deployTime() && this.deployTime() <= this.time(),
  );
  protected readonly environment = computed(() => {
    if (this.creates()) return 'pro';
    const names = this.target()?.environments.map(({ name }) => name) ?? [];
    const chosen = this.chosenEnvironment();
    return names.includes(chosen) ? chosen : (names[0] ?? chosen);
  });
  protected readonly environmentOptions = computed(() =>
    (this.target()?.environments ?? []).map(({ name }) => ({
      value: name,
      label: name.toUpperCase(),
    })),
  );
  private readonly place = computed(() =>
    this.target()?.environments.find(({ name }) => name === this.environment()),
  );
  protected readonly deployed = computed(() => this.place()?.deployed ?? null);

  private readonly placeKey = computed(() =>
    this.target() ? `${this.componentId()}/${this.environment()}` : '',
  );
  private readonly foundVersions = signal<{ place: string; versions: Version[] } | undefined>(
    undefined,
  );
  protected readonly versions = computed(() => {
    const found = this.foundVersions();
    if (found?.place !== this.placeKey()) return undefined;
    const { pinned } = this;
    const missing =
      pinned?.place === found.place &&
      !found.versions.some(({ commit }) => commit === pinned.version.commit);
    return missing ? [pinned.version, ...found.versions] : found.versions;
  });

  protected readonly releaseOptions = computed((): Option[] => {
    const branch = this.place()?.branch;
    const versions = (this.versions() ?? []).map((version) => {
      const name = versionName(version);
      const short = version.commit.slice(0, 7);
      return { value: version.commit, label: name === short ? short : `${name} · ${short}` };
    });
    const latest = this.tagDeploys() === null ? [] : [{ value: LAST, label: LATEST }];
    if (!branch && versions.length + latest.length === 0) {
      return [{ value: '', label: 'Sin versiones' }];
    }
    return [
      ...latest,
      ...(branch ? [{ value: BRANCH, label: `Lo último de ${branch}` }] : []),
      ...versions,
    ];
  });
  protected readonly releaseKey = computed(() => {
    const keys = this.releaseOptions().map(({ value }) => value);
    const chosen = this.chosenRelease();
    if (chosen && keys.includes(chosen)) return chosen;
    if (keys.includes(LAST)) return LAST;
    const firstVersion = keys.find((key) => key !== BRANCH);
    if (this.repeat() === 'once' && firstVersion) return firstVersion;
    return keys[0] ?? '';
  });
  private readonly release = computed((): Release | undefined => {
    const key = this.releaseKey();
    const branch = this.place()?.branch;
    if (key === LAST) return { kind: 'latest' };
    if (key === BRANCH && branch) return { kind: 'branch', branch };
    const version = this.versions()?.find(({ commit }) => commit === key);
    return version && { kind: 'version', ...version };
  });
  protected readonly newVersion = computed(() => {
    const release = this.release();
    if (!release) return '';
    return releaseName(release);
  });
  protected readonly facts = computed(() => {
    if (!this.creates()) return undefined;
    const repetition = { repeat: this.repeat(), date: this.date() };
    return [
      { label: 'Desde', value: this.date() ? fullDay(this.date()) : '' },
      { label: 'Repetir', value: repetitionName(repetition) },
      { label: 'Crear', value: this.time() },
      { label: 'Desplegar', value: this.apart() ? this.deployTime() : this.time() },
    ];
  });

  protected readonly conditions = computed(() => {
    const names = Object.keys(conditionNames) as (keyof Conditions)[];
    if (this.action() === 'create') return [];
    return names.filter(
      (name) =>
        (name !== 'requireCi' || !this.creates()) &&
        (name !== 'requirePre' || (this.hasPreFirst() && (!this.creates() || this.apart()))),
    );
  });
  private readonly hasPreFirst = computed(
    () =>
      this.environment() === 'pro' &&
      !!this.target()?.environments.some(({ name }) => name === 'pre'),
  );
  protected readonly timely = computed(
    () =>
      (this.creates() || !this.versions() || !!this.release()) &&
      !this.tooEarly() &&
      (!this.apart() || !!this.deployTime()) &&
      !!this.date() &&
      !!this.time(),
  );
  protected readonly ready = computed(
    () =>
      !this.attempt.busy() &&
      !this.attempt.locked() &&
      this.timely() &&
      (this.creates() || !!this.versions()),
  );
  protected readonly moments = createPreview(
    '/schedules/preview',
    () => this.timely() && (this.creates() || !!this.release()) && this.request(),
  );

  constructor() {
    effect((onCleanup) => {
      const place = this.placeKey();
      if (!place) return;
      let current = true;
      onCleanup(() => {
        current = false;
      });
      untracked(async () => {
        const versions = await this.api
          .get<Version[]>(`/schedules/targets/${place}`)
          .catch((error) => {
            if (current) this.toasts.show(problemText(error), 'bad');
            return [];
          });
        if (current) this.foundVersions.set({ place, versions });
      });
    });
    effect(() => {
      if (!this.attempt.notice()) this.past.set(false);
    });
  }

  protected require(condition: keyof Conditions, value: boolean) {
    this.required.update((required) => ({ ...required, [condition]: value }));
  }

  protected submit() {
    if (!this.ready()) return undefined;
    if (this.environment() === 'pre' || this.action() === 'create') return this.save();
    this.confirming.set(true);
    return undefined;
  }

  protected async save(confirmation?: string) {
    this.confirming.set(false);
    const id = this.id();
    let saved: Schedule | undefined;
    await this.attempt.run(async () => {
      const request = { ...this.request(), confirmation };
      try {
        const result = await this.confirmation.guard(() =>
          id
            ? this.api.put<Schedule>(`/schedules/${encodeURIComponent(id)}`, request)
            : this.api.post<Schedule>('/schedules', request),
        );
        if (result !== cancelled) saved = result;
      } catch (error) {
        this.past.set(error instanceof ApiProblem && error.details.reason === 'past');
        throw error;
      }
    });
    if (!saved) return;
    await this.router.navigateByUrl('/schedules');
    const day = dayName(saved.nextRunAt, new Date(), saved.repeat !== 'once');
    this.toasts.show(
      `Programado para ${/^(hoy|mañana)$/.test(day) ? day : `el ${day}`}, ${saved.time}`,
      'ok',
      id ? undefined : { label: 'Deshacer', run: () => void this.undo(saved) },
    );
  }

  private async undo(saved: Schedule | undefined) {
    if (!saved) return;
    try {
      await this.api.delete(`/schedules/${saved.id}`);
      this.changes.notify();
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    }
  }

  private request() {
    const conditions = this.conditions();
    const required = this.required();
    const asked = (name: keyof Conditions) => conditions.includes(name) && required[name];
    return {
      componentId: this.componentId(),
      environment: this.environment(),
      action: this.action(),
      ...(this.creates() ? { level: this.level() } : { release: this.release() }),
      ...(this.action() === 'both' && { deployTime: this.apart() ? this.deployTime() : null }),
      date: this.date(),
      time: this.time(),
      repeat: this.repeat(),
      requireCi: asked('requireCi'),
      requirePre: asked('requirePre'),
      requireIdle: asked('requireIdle'),
      requireApproval: asked('requireApproval'),
    };
  }

  private fill(schedule: Schedule) {
    const { componentId, environment, action, level, release, date, time, deployTime, repeat } =
      schedule;
    this.chosenAction.set(action);
    if (level) this.level.set(level);
    if (deployTime) this.deployTime.set(deployTime);
    if (release?.kind === 'version') {
      const { commit, version, number } = release;
      this.pinned = {
        place: `${componentId}/${environment}`,
        version: { commit, version, number },
      };
    }
    this.componentId.set(componentId);
    this.chosenEnvironment.set(environment);
    if (release) this.chosenRelease.set(keyOf(release));
    this.date.set(date);
    this.chosenTime.set(time);
    this.repeat.set(repeat);
    const { requireCi, requirePre, requireIdle, requireApproval } = schedule;
    this.required.set({ requireCi, requirePre, requireIdle, requireApproval });
  }
}

function keyOf(release: Release) {
  if (release.kind === 'latest') return LAST;
  return release.kind === 'branch' ? BRANCH : release.commit;
}

const actionsOf = (actions: readonly Action[], names: Partial<Record<Action, string>> = {}) =>
  actions.map((value) => ({ value, label: names[value] ?? actionNames[value] }));

function optionsOf<Value extends string>(names: Record<Value, string>) {
  return (Object.keys(names) as Value[]).map((value) => ({ value, label: names[value] }));
}
