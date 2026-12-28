import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import {
  type Action,
  actionNames,
  clockTime,
  conditionNames,
  dayName,
  fullDay,
  type Level,
  levelNames,
  localDay,
  repetitionNames,
  weekdayNames,
} from '../schedules/schedule';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { SelectField } from '../ui/select-field';
import { Toggle } from '../ui/toggle';
import { NextTime } from './next-time';
import type { NexusStatus } from './nexus';
import { type NexusRules, RULES_PATH } from './rules';
import {
  alwaysFor,
  deployDayName,
  type Moments,
  type NexusSchedule,
  type NexusScheduleWithRuns,
} from './schedule';

const DAY = 86_400_000;
const PAUSE_TYPING = 250;
const weekdays = [1, 2, 3, 4, 5, 6, 7];

/** Every weekday is a choice of its own, and then the schedule is weekly. */
type RepetitionChoice = 'once' | 'daily' | 'weekdays' | `${number}`;

@Component({
  imports: [
    Field,
    Icon,
    LoadError,
    NextTime,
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
          @if (attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ past() ? 'No se ha programado' : notice.text }}</nx-note>
          }
          <div class="columns">
            <div class="card fields">
              @if (data.official) {
                <nx-segments
                  titled
                  label="Qué"
                  [options]="actions"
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
                <nx-select-field
                  label="Versión"
                  [options]="releases"
                  value="latest"
                  [disabled]="attempt.busy()"
                />
              }
              @if (creates()) {
                <div class="halves">
                  <nx-select-field
                    label="Crear"
                    [options]="repetitions"
                    [value]="repetition()"
                    (valueChange)="chooseRepetition($event)"
                    [disabled]="attempt.busy()"
                  />
                  <nx-field
                    label="Crear a las"
                    kind="time"
                    [value]="time()"
                    (valueChange)="time.set($event); attempt.clear()"
                    [disabled]="attempt.busy()"
                  />
                </div>
              }
              @if (action() === 'both') {
                <div class="halves">
                  <nx-select-field
                    label="Desplegar"
                    [options]="deployDays"
                    [value]="deployDay()"
                    (valueChange)="deployDay.set($event); attempt.clear()"
                    [disabled]="attempt.busy()"
                  />
                  <nx-field
                    label="Desplegar a las"
                    kind="time"
                    [value]="deployTime()"
                    (valueChange)="deployTime.set($event); attempt.clear()"
                    [error]="tooEarly() ? 'Después de las ' + time() : undefined"
                    [disabled]="attempt.busy()"
                  />
                </div>
              } @else if (action() === 'deploy') {
                <div class="halves">
                  <nx-select-field
                    label="Desplegar"
                    [options]="repetitions"
                    [value]="repetition()"
                    (valueChange)="chooseRepetition($event)"
                    [disabled]="attempt.busy()"
                  />
                  <nx-field
                    label="Desplegar a las"
                    kind="time"
                    [value]="time()"
                    (valueChange)="time.set($event); attempt.clear()"
                    [disabled]="attempt.busy()"
                  />
                </div>
              }
              <div class="halves">
                <nx-field
                  [label]="repetition() === 'once' ? 'Día' : 'Desde'"
                  kind="date"
                  [value]="date()"
                  (valueChange)="date.set($event); attempt.clear()"
                  [error]="past() ? 'Elige un día futuro' : undefined"
                  [disabled]="attempt.busy()"
                />
              </div>
            </div>
            <section class="column">
              @if (timely()) {
                <h2>Próxima vez</h2>
                <nx-next-time [moments]="moments()" [creates]="creates()" [deploys]="deploys()" />
              }
              <h2>Solo si</h2>
              <ul class="list conditions">
                @for (condition of always(); track condition) {
                  <li>
                    <span>{{ condition }}</span>
                    <nx-icon name="check" [size]="18" [weight]="2" />
                  </li>
                }
                @if (deploys()) {
                  <li>
                    <nx-toggle
                      [label]="names.requireIdle"
                      [(checked)]="requireIdle"
                      [disabled]="attempt.busy()"
                    />
                  </li>
                  <li>
                    <nx-toggle
                      [label]="names.requireApproval"
                      [(checked)]="requireApproval"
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
        } @else if (data.failure()) {
          <nx-load-error (retry)="data.load()" />
        } @else {
          <div class="columns" aria-busy="true">
            <span class="skeleton block"></span>
            <span class="skeleton half-block"></span>
          </div>
        }
        @if (data.value()) {
          <button foot class="button primary phone-only" type="submit" [disabled]="!ready()">
            <nx-icon [name]="attempt.busy() ? 'spinner' : 'clock'" [size]="18" />
            {{ attempt.busy() ? 'Programando' : 'Programar' }}
          </button>
        }
      </nx-page>
    </form>
  `,
})
export class NexusScheduleForm {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);

  readonly id = input<string>();
  protected readonly back = computed(() => {
    const id = this.id();
    return id
      ? { path: `/nexus/schedules/${id}`, label: 'Programado' }
      : { path: '/nexus', label: 'Nexus' };
  });
  protected readonly names = conditionNames;
  protected readonly actions = optionsOf({
    create: actionNames.create,
    deploy: actionNames.deploy,
    both: 'Las dos',
  });
  protected readonly levels = optionsOf(levelNames);
  protected readonly releases = [{ value: 'latest', label: 'Última publicada' }];
  protected readonly repetitions: { value: RepetitionChoice; label: string }[] = [
    { value: 'once', label: repetitionNames.once },
    { value: 'daily', label: repetitionNames.daily },
    { value: 'weekdays', label: repetitionNames.weekdays },
    ...weekdays.map((day) => ({ value: `${day}` as const, label: weeklyName(day) })),
  ];
  protected readonly deployDays = [
    { value: '', label: deployDayName(null) },
    ...weekdays.map((day) => ({ value: `${day}`, label: deployDayName(day) })),
  ];
  protected readonly attempt = new Attempt();
  protected readonly past = signal(false);

  protected readonly chosenAction = signal<Action>('both');
  protected readonly level = signal<Level>('recommended');
  protected readonly date = signal(localDay(new Date(Date.now() + DAY)));
  protected readonly time = signal('08:00');
  protected readonly deployTime = signal('09:00');
  protected readonly deployDay = signal('');
  protected readonly repetition = signal<RepetitionChoice>('once');
  protected readonly moments = signal<Moments | undefined>(undefined);
  protected readonly requireIdle = signal(true);
  protected readonly requireApproval = signal(false);

  protected readonly data = createLoader(async () => {
    const id = this.id();
    const [{ official }, rules, schedule] = await Promise.all([
      this.api.get<NexusStatus>('/admin/nexus'),
      this.api.get<NexusRules>(RULES_PATH),
      id ? this.api.get<NexusSchedule>(this.path(id)) : undefined,
    ]);
    if (schedule) this.fill(schedule);
    return { official, rules };
  });

  /** Only the official repository has versions to create. */
  protected readonly action = computed(() =>
    this.data.value()?.official ? this.chosenAction() : 'deploy',
  );
  protected readonly creates = computed(() => this.action() !== 'deploy');
  protected readonly deploys = computed(() => this.action() !== 'create');
  protected readonly always = computed(() => alwaysFor(this.action(), this.data.value()?.rules));
  protected readonly tooEarly = computed(
    () =>
      this.action() === 'both' &&
      !this.deployDay() &&
      !!this.deployTime() &&
      this.deployTime() <= this.time(),
  );
  protected readonly timely = computed(
    () =>
      !this.tooEarly() &&
      (this.action() !== 'both' || !!this.deployTime()) &&
      !!this.date() &&
      !!this.time(),
  );
  protected readonly ready = computed(
    () => !this.attempt.busy() && !this.attempt.locked() && this.timely(),
  );
  /** A weekly schedule starts on the first of its days. */
  private readonly start = computed(() => {
    const day = Number(this.repetition());
    return day && this.date() ? firstOn(day, this.date()) : this.date();
  });
  private readonly facts = computed(() => {
    const repetition = this.repetition();
    const day =
      repetition === 'once'
        ? fullDay(this.start())
        : (this.repetitions.find(({ value }) => value === repetition)?.label ?? '');
    const started = `${day}, ${this.time()}`;
    if (!this.creates()) return [{ label: 'Desplegar', value: started }];
    const deployed = `${deployDayName(Number(this.deployDay()) || null)}, ${this.deployTime()}`;
    return [
      { label: 'Crear', value: started },
      { label: 'Desplegar', value: deployed },
    ];
  });

  constructor() {
    effect(() => {
      if (!this.attempt.notice()) this.past.set(false);
    });
    effect((onCleanup) => {
      if (!this.data.value() || !this.timely()) return;
      const request = this.request();
      let current = true;
      const timer = setTimeout(async () => {
        const moments = await this.api
          .post<Moments>('/admin/nexus/schedules/preview', request)
          .catch(() => undefined);
        if (current) this.moments.set(moments ?? noMoments);
      }, PAUSE_TYPING);
      onCleanup(() => {
        current = false;
        clearTimeout(timer);
      });
    });
  }

  protected chooseRepetition(repetition: RepetitionChoice) {
    this.repetition.set(repetition);
    const day = Number(repetition);
    if (day) this.date.set(firstOn(day, localDay(new Date(Date.now() + DAY))));
    this.attempt.clear();
  }

  protected async submit() {
    if (!this.ready()) return;
    const id = this.id();
    let saved: NexusScheduleWithRuns | undefined;
    await this.attempt.run(async () => {
      try {
        const result = await this.confirm(() =>
          id
            ? this.api.put<NexusScheduleWithRuns>(this.path(id), this.request())
            : this.api.post<NexusScheduleWithRuns>('/admin/nexus/schedules', this.request()),
        );
        if (result !== cancelled) saved = result;
      } catch (error) {
        this.past.set(error instanceof ApiProblem && error.details.reason === 'past');
        throw error;
      }
    });
    if (!saved) return;
    await this.router.navigateByUrl('/nexus');
    const { next, nextRunAt, repeat } = saved;
    const moment = next.createAt ?? next.deployAt ?? nextRunAt;
    const day = dayName(moment, new Date(), repeat !== 'once');
    this.toasts.show(
      `Programado para ${/^(hoy|mañana)$/.test(day) ? day : `el ${day}`}, ${clockTime(moment)}`,
    );
  }

  /** Nobody will be there when it deploys, so this is when it is confirmed. */
  private confirm<Result>(save: () => Promise<Result>) {
    return this.deploys()
      ? this.confirmation.require({ action: 'Programar', facts: this.facts() }, save)
      : this.confirmation.guard(save);
  }

  private request() {
    const action = this.action();
    return {
      action,
      ...(this.creates() && { level: this.level() }),
      ...(action === 'both' && {
        deployTime: this.deployTime(),
        deployDay: Number(this.deployDay()) || null,
      }),
      date: this.start(),
      time: this.time(),
      repeat: Number(this.repetition()) ? 'weekly' : this.repetition(),
      requireIdle: this.deploys() && this.requireIdle(),
      requireApproval: this.deploys() && this.requireApproval(),
    };
  }

  private fill(schedule: NexusSchedule) {
    const { action, level, date, time, deployTime, deployDay, repeat } = schedule;
    this.chosenAction.set(action);
    if (level) this.level.set(level);
    if (deployTime) this.deployTime.set(deployTime);
    this.date.set(date);
    this.time.set(time);
    this.deployDay.set(deployDay ? `${deployDay}` : '');
    this.repetition.set(repeat === 'weekly' ? `${weekdayOf(date)}` : repeat);
    if (action === 'create') return;
    this.requireIdle.set(schedule.requireIdle);
    this.requireApproval.set(schedule.requireApproval);
  }

  private path(id: string) {
    return `/admin/nexus/schedules/${encodeURIComponent(id)}`;
  }
}

function optionsOf<Value extends string>(names: Record<Value, string>) {
  return (Object.keys(names) as Value[]).map((value) => ({ value, label: names[value] }));
}

const noMoments: Moments = { createAt: null, deployAt: null, movedFrom: null, movedBy: null };

const weeklyName = (day: number) => `Cada ${weekdayNames[day - 1]}`;

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

function firstOn(day: number, date: string) {
  const ahead = (day - weekdayOf(date) + 7) % 7;
  return new Date(Date.parse(`${date}T00:00:00Z`) + ahead * DAY).toISOString().slice(0, 10);
}
