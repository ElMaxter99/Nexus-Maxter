import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import {
  type Action,
  actionNames,
  conditionNames,
  dayName,
  fullDay,
  type Level,
  levelNames,
  localDay,
  type Repetition,
  repetitionName,
  repetitionNames,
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
import type { NexusStatus } from './nexus';
import { alwaysFor, type NexusSchedule } from './schedule';

const DAY = 86_400_000;

@Component({
  imports: [Field, Icon, LoadError, Note, Page, RouterLink, Segments, SelectField, Toggle],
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
              <div class="halves">
                <nx-field
                  [label]="repeat() === 'once' ? 'Día' : 'Desde'"
                  kind="date"
                  [value]="date()"
                  (valueChange)="date.set($event); attempt.clear()"
                  [error]="past() ? 'Elige un día futuro' : undefined"
                  [disabled]="attempt.busy()"
                />
                <nx-select-field
                  label="Repetir"
                  [options]="repetitions()"
                  [value]="repeat()"
                  (valueChange)="repeat.set($event); attempt.clear()"
                  [disabled]="attempt.busy()"
                />
              </div>
              <div class="halves">
                <nx-field
                  [label]="creates() ? 'Crear a las' : 'Hora'"
                  kind="time"
                  [value]="time()"
                  (valueChange)="time.set($event); attempt.clear()"
                  [disabled]="attempt.busy()"
                />
                @if (action() === 'both') {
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
            </div>
            <section class="column">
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
  protected readonly repetitions = computed(() =>
    optionsOf(repetitionNames).map(({ value }) => ({
      value,
      label: repetitionName({ repeat: value, date: this.date() }),
    })),
  );
  protected readonly attempt = new Attempt();
  protected readonly past = signal(false);

  protected readonly chosenAction = signal<Action>('both');
  protected readonly level = signal<Level>('recommended');
  protected readonly date = signal(localDay(new Date(Date.now() + DAY)));
  protected readonly time = signal('08:00');
  protected readonly deployTime = signal('09:00');
  protected readonly repeat = signal<Repetition>('once');
  protected readonly requireIdle = signal(true);
  protected readonly requireApproval = signal(false);

  protected readonly data = createLoader(async () => {
    const id = this.id();
    const [{ official }, schedule] = await Promise.all([
      this.api.get<NexusStatus>('/admin/nexus'),
      id ? this.api.get<NexusSchedule>(this.path(id)) : undefined,
    ]);
    if (schedule) this.fill(schedule);
    return { official };
  });

  /** Only the official repository has versions to create. */
  protected readonly action = computed(() =>
    this.data.value()?.official ? this.chosenAction() : 'deploy',
  );
  protected readonly creates = computed(() => this.action() !== 'deploy');
  protected readonly deploys = computed(() => this.action() !== 'create');
  protected readonly always = computed(() => alwaysFor(this.action()));
  protected readonly tooEarly = computed(
    () => this.action() === 'both' && !!this.deployTime() && this.deployTime() <= this.time(),
  );
  protected readonly ready = computed(
    () =>
      !this.attempt.busy() &&
      !this.attempt.locked() &&
      !this.tooEarly() &&
      (this.action() !== 'both' || !!this.deployTime()) &&
      !!this.date() &&
      !!this.time(),
  );
  private readonly facts = computed(() => {
    const repeat = this.repeat();
    const date = this.date();
    return [
      ...(repeat === 'once'
        ? [{ label: 'Día', value: fullDay(date) }]
        : [{ label: 'Repetir', value: repetitionName({ repeat, date }) }]),
      ...(this.creates() ? [{ label: 'Crear', value: this.time() }] : []),
      { label: 'Desplegar', value: this.creates() ? this.deployTime() : this.time() },
    ];
  });

  constructor() {
    effect(() => {
      if (!this.attempt.notice()) this.past.set(false);
    });
  }

  protected async submit() {
    if (!this.ready()) return;
    const id = this.id();
    let saved: NexusSchedule | undefined;
    await this.attempt.run(async () => {
      try {
        const result = await this.confirm(() =>
          id
            ? this.api.put<NexusSchedule>(this.path(id), this.request())
            : this.api.post<NexusSchedule>('/admin/nexus/schedules', this.request()),
        );
        if (result !== cancelled) saved = result;
      } catch (error) {
        this.past.set(error instanceof ApiProblem && error.details.reason === 'past');
        throw error;
      }
    });
    if (!saved) return;
    await this.router.navigateByUrl('/nexus');
    const { nextRunAt, repeat, time } = saved;
    const day = dayName(nextRunAt, new Date(), repeat !== 'once');
    this.toasts.show(`Programado para ${/^(hoy|mañana)$/.test(day) ? day : `el ${day}`}, ${time}`);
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
      ...(action === 'both' && { deployTime: this.deployTime() }),
      date: this.date(),
      time: this.time(),
      repeat: this.repeat(),
      requireIdle: this.deploys() && this.requireIdle(),
      requireApproval: this.deploys() && this.requireApproval(),
    };
  }

  private fill(schedule: NexusSchedule) {
    const { action, level, date, time, deployTime, repeat } = schedule;
    this.chosenAction.set(action);
    if (level) this.level.set(level);
    if (deployTime) this.deployTime.set(deployTime);
    this.date.set(date);
    this.time.set(time);
    this.repeat.set(repeat);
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
