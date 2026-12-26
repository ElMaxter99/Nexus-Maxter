import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { TargetIcon } from '../ui/target-icon';
import { outcomeOf, type PastRun, type ScheduleWithRuns } from './run';
import {
  actionNames,
  type Conditions,
  capitalize,
  conditionNames,
  contentName,
  dayName,
  fullDay,
  lastRunOf,
  localDay,
  missedText,
  nextMoment,
  repetitionName,
  stateOf,
  waitingText,
} from './schedule';
import { ScheduleRun } from './schedule-run';

const REFRESH_WHILE_WAITING = 30_000;
const REFRESH_WHILE_RUNNING = 5_000;
const DAY = 86_400_000;

@Component({
  imports: [
    NeedsConnection,
    Badge,
    Dialog,
    EnvironmentTag,
    Icon,
    LoadError,
    NgTemplateOutlet,
    Note,
    Page,
    RouterLink,
    ScheduleRun,
    TargetIcon,
  ],
  template: `
    <nx-page heading="Programado" [back]="back">
      @if (details(); as schedule) {
        <div action class="actions wide-only">
          <ng-container [ngTemplateOutlet]="actions" [ngTemplateOutletContext]="{ schedule }" />
        </div>
      }
      @if (details(); as schedule) {
        @if (schedule.waiting; as text) {
          <nx-note kind="wait">{{ text }}</nx-note>
        } @else if (schedule.missed) {
          <nx-note kind="bad">
            {{ schedule.missed }}
            @if (schedule.checksUrl; as url) {
              <a nxNeedsConnection action class="button wide-only" [href]="url" target="_blank" rel="noopener"
                >Ver ejecución</a
              >
            }
          </nx-note>
          @if (schedule.checksUrl; as url) {
            <a nxNeedsConnection class="button phone-only" [href]="url" target="_blank" rel="noopener"
              >Ver ejecución</a
            >
          }
        }
        @if (schedule.action !== 'deploy') {
          <div class="columns">
            <div class="column">
              @if (schedule.shown; as run) {
                <nx-schedule-run
                  [run]="run"
                  [schedule]="schedule"
                  (changed)="changed($event)"
                  (stale)="reload()"
                />
              } @else {
                <ng-container [ngTemplateOutlet]="info" [ngTemplateOutletContext]="{ schedule }" />
                <ng-container [ngTemplateOutlet]="solo" [ngTemplateOutletContext]="{ schedule }" />
              }
            </div>
            <div class="column">
              @if (schedule.shown) {
                <ng-container [ngTemplateOutlet]="info" [ngTemplateOutletContext]="{ schedule }" />
              }
              @if (schedule.past.length) {
                <section class="column" [class.wide-only]="schedule.shown">
                  <h2>Últimas veces</h2>
                  <ul class="list past-runs">
                    @for (run of schedule.past; track run.id) {
                      <li>
                        <span class="muted">{{ run.day }}</span>
                        <span class="lines mono">{{ run.tag }}</span>
                        <nx-badge [kind]="run.outcome.kind" [icon]="run.outcome.icon">{{
                          run.outcome.label
                        }}</nx-badge>
                      </li>
                    }
                  </ul>
                </section>
              }
            </div>
          </div>
        } @else {
        <div class="columns">
          <div class="card">
            <div class="identity-row">
              <nx-target-icon [target]="schedule.target" />
              <span class="lines">
                <span class="label-main">{{ schedule.component }}</span>
                <span class="label-sub mono">{{ schedule.version }}</span>
              </span>
              <nx-environment-tag [name]="schedule.environment" />
            </div>
            <dl class="pairs">
              <div>
                <dt>Cuándo</dt>
                <dd>{{ schedule.moment }}</dd>
              </div>
              <div>
                <dt>Repetir</dt>
                <dd>{{ schedule.repetition }}</dd>
              </div>
              <div>
                <dt>Estado</dt>
                <dd>
                  <nx-badge [kind]="schedule.state.kind">{{ schedule.state.label }}</nx-badge>
                </dd>
              </div>
              @if (schedule.last; as last) {
                <div>
                  <dt>Último</dt>
                  <dd>
                    <nx-badge [kind]="last.kind">{{ last.label }}</nx-badge>
                  </dd>
                </div>
              }
            </dl>
          </div>
          <ng-container [ngTemplateOutlet]="solo" [ngTemplateOutletContext]="{ schedule }" />
        </div>
        }
        <div class="stack tight phone-only">
          <ng-container [ngTemplateOutlet]="actions" [ngTemplateOutletContext]="{ schedule }" />
        </div>
      } @else if (schedule.failure()) {
        <nx-load-error (retry)="schedule.load()" />
      } @else {
        <div class="columns" aria-busy="true">
          <span class="skeleton block"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
    <ng-template #solo let-schedule="schedule">
      @if (schedule.conditions.length > 0) {
        <section class="column">
          <h2>Solo si</h2>
          <ul class="list conditions">
            @for (condition of schedule.conditions; track condition) {
              <li>
                <span>{{ condition }}</span>
                <nx-icon name="check" [size]="18" [weight]="2" />
              </li>
            }
          </ul>
        </section>
      }
    </ng-template>
    <ng-template #info let-schedule="schedule">
      <div class="card">
        <div class="identity-row">
          <nx-target-icon [target]="schedule.target" />
          <span class="lines">
            <span class="label-main">{{ schedule.component }}</span>
            <span class="label-sub">{{ schedule.what }}</span>
          </span>
          @if (schedule.action === 'both') {
            <nx-environment-tag [name]="schedule.environment" />
          }
        </div>
        <dl class="pairs">
          @for (fact of schedule.facts; track fact.label) {
            <div>
              <dt>{{ fact.label }}</dt>
              <dd>{{ fact.value }}</dd>
            </div>
          }
          @if (schedule.status === 'paused') {
            <div>
              <dt>Estado</dt>
              <dd><nx-badge kind="off">En pausa</nx-badge></dd>
            </div>
          }
        </dl>
      </div>
    </ng-template>
    <ng-template #actions let-schedule="schedule">
      @if (schedule.status === 'active') {
        <button nxNeedsConnection class="button" type="button" [disabled]="busy()" (click)="pause()">
          <nx-icon [name]="busy() === 'pause' ? 'spinner' : 'pause'" [size]="18" />
          Pausar
        </button>
      } @else if (schedule.status === 'paused') {
        <button nxNeedsConnection class="button primary" type="button" [disabled]="busy()" (click)="resume()">
          <nx-icon [name]="busy() === 'resume' ? 'spinner' : 'play'" [size]="18" />
          Reanudar
        </button>
      }
      <a nxNeedsConnection class="button" [routerLink]="['/schedules', id(), 'edit']">
        <nx-icon name="edit" [size]="18" />
        {{ schedule.status === 'blocked' || schedule.status === 'done' ? 'Reprogramar' : 'Editar' }}
      </a>
      <button nxNeedsConnection class="button ghost" type="button" [disabled]="busy()" (click)="asking.set(true)">
        <nx-icon name="trash" [size]="18" />
        Borrar
      </button>
    </ng-template>
    @if (asking() && details(); as schedule) {
      <nx-dialog label="Borrar programado" (closed)="asking.set(false)">
        <h2>¿Borrar este programado?</h2>
        <div class="spread">
          <strong>{{ schedule.component }}</strong>
          @if (schedule.action !== 'create') {
            <nx-environment-tag [name]="schedule.environment" />
          }
        </div>
        <p class="muted">{{ schedule.moment }}</p>
        <div class="actions to-end">
          <button class="button" type="button" (click)="asking.set(false)">Cancelar</button>
          <button class="button danger" type="button" [disabled]="busy()" (click)="remove()">
            Borrar
          </button>
        </div>
      </nx-dialog>
    }
  `,
})
export class ScheduleDetails {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);

  readonly id = input.required<string>();
  protected readonly back = { path: '/schedules', label: 'Programados' };
  protected readonly asking = signal(false);
  protected readonly busy = signal<'pause' | 'resume' | 'remove' | false>(false);
  protected readonly schedule = createLoader(() => this.api.get<ScheduleWithRuns>(this.path()));

  protected readonly details = computed(() => {
    const schedule = this.schedule.value();
    if (!schedule) return undefined;
    const { run, runs } = schedule;
    const shown = run && isRecent(run) ? run : null;
    return {
      ...schedule,
      shown,
      past: [...(run && !shown ? [run] : []), ...runs].map((one) => ({
        id: one.id,
        day: capitalize(dayName(one.plannedAt)),
        tag: one.taggedAt ? one.tag : null,
        outcome: outcomeOf(one),
      })),
      what: actionNames[schedule.action],
      facts: factsOf(schedule),
      version: contentName(schedule),
      moment: nextMoment(schedule),
      repetition: repetitionName(schedule),
      state: stateOf(schedule),
      last: lastRunOf(schedule),
      waiting: waitingText(schedule),
      missed: missedText(schedule),
      conditions: conditionsOf(schedule),
    };
  });

  constructor() {
    effect((onCleanup) => {
      const { waitingUntil, run } = this.schedule.value() ?? {};
      if (!waitingUntil && !run?.unfinished) return;
      const isStill = !run || ['waiting', 'approval', 'pending'].includes(run.state);
      const timer = setInterval(
        () => void this.schedule.load(),
        isStill ? REFRESH_WHILE_WAITING : REFRESH_WHILE_RUNNING,
      );
      onCleanup(() => clearInterval(timer));
    });
  }

  protected reload() {
    return this.schedule.load();
  }

  protected changed(schedule: ScheduleWithRuns) {
    this.schedule.set(schedule);
  }

  protected pause() {
    return this.run('pause', async () => {
      this.schedule.set(await this.api.post<ScheduleWithRuns>(`${this.path()}/pause`));
      this.toasts.show('En pausa');
    });
  }

  protected resume() {
    return this.run('resume', async () => {
      this.schedule.set(await this.api.post<ScheduleWithRuns>(`${this.path()}/resume`));
      this.toasts.show('Reanudado');
    });
  }

  protected remove() {
    return this.run('remove', async () => {
      await this.api.delete(this.path());
      await this.router.navigateByUrl('/schedules');
      this.toasts.show('Programado borrado');
    });
  }

  private async run(action: 'pause' | 'resume' | 'remove', act: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(action);
    try {
      if ((await this.confirmation.guard(act)) === cancelled) return;
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      this.asking.set(false);
      this.busy.set(false);
    }
  }

  private path() {
    return `/schedules/${encodeURIComponent(this.id())}`;
  }
}

/** What still needs someone stays in sight, and the rest only for a day. */
const isRecent = ({ state, unfinished, plannedAt }: PastRun & { unfinished: boolean }) =>
  unfinished ||
  state === 'failed' ||
  state === 'review' ||
  Date.now() - Date.parse(plannedAt) < DAY;

function factsOf(schedule: ScheduleWithRuns) {
  const { time, deployTime, status, repeat, nextRunAt, date } = schedule;
  const when = (at: string) =>
    repeat === 'once'
      ? `${capitalize(dayName(momentOf(date)))}, ${at}`
      : `${repetitionName(schedule)}, ${at}`;
  const facts = [
    { label: 'Versión', value: contentName(schedule) },
    { label: 'Crear', value: when(time) },
  ];
  if (deployTime) facts.push({ label: 'Desplegar', value: when(deployTime) });
  if (status === 'active' && repeat !== 'once') {
    facts.push({ label: 'Próxima', value: fullDay(localDay(new Date(nextRunAt))) });
  }
  return facts;
}

const momentOf = (date: string) => new Date(`${date}T12:00:00Z`);

function conditionsOf(schedule: ScheduleWithRuns) {
  if (schedule.action !== 'deploy') {
    return [
      'Hay cambios nuevos',
      'Ensayo correcto',
      ...(schedule.requirePre ? ['Antes en PRE'] : []),
      ...(schedule.action === 'both' && schedule.requireIdle ? [conditionNames.requireIdle] : []),
      ...(schedule.requireApproval ? [conditionNames.requireApproval] : []),
    ];
  }
  const names = Object.keys(conditionNames) as (keyof Conditions)[];
  return names
    .filter((name) => schedule[name] && !(name === 'requirePre' && schedule.environment === 'pre'))
    .map((name) => conditionNames[name]);
}
