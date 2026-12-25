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
import {
  type Conditions,
  conditionNames,
  lastRunOf,
  missedText,
  nextMoment,
  releaseName,
  repetitionNames,
  type Schedule,
  stateOf,
  waitingText,
} from './schedule';

const REFRESH_WHILE_WAITING = 30_000;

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
        </div>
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
          <nx-environment-tag [name]="schedule.environment" />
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
  protected readonly schedule = createLoader(() => this.api.get<Schedule>(this.path()));

  protected readonly details = computed(() => {
    const schedule = this.schedule.value();
    if (!schedule) return undefined;
    return {
      ...schedule,
      version: releaseName(schedule.release),
      moment: nextMoment(schedule),
      repetition: repetitionNames[schedule.repeat],
      state: stateOf(schedule),
      last: lastRunOf(schedule),
      waiting: waitingText(schedule),
      missed: missedText(schedule),
      conditions: conditionsOf(schedule),
    };
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.schedule.value()?.waitingUntil) return;
      const timer = setInterval(() => void this.schedule.load(), REFRESH_WHILE_WAITING);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected pause() {
    return this.run('pause', async () => {
      this.schedule.set(await this.api.post<Schedule>(`${this.path()}/pause`));
      this.toasts.show('En pausa');
    });
  }

  protected resume() {
    return this.run('resume', async () => {
      this.schedule.set(await this.api.post<Schedule>(`${this.path()}/resume`));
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

function conditionsOf(schedule: Schedule) {
  const names = Object.keys(conditionNames) as (keyof Conditions)[];
  return names
    .filter((name) => schedule[name] && !(name === 'requirePre' && schedule.environment === 'pre'))
    .map((name) => conditionNames[name]);
}
