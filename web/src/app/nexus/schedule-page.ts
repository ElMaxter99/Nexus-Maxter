import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, type Identity } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { PastRuns } from '../schedules/past-runs';
import { actionNames } from '../schedules/schedule';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { nexusProblem } from './nexus';
import {
  conditionsOf,
  factsOf,
  isRecent,
  momentOf,
  type NexusScheduleWithRuns,
  outcomeOf,
  refreshOf,
  shortDayOf,
} from './schedule';
import { NexusRunCard } from './schedule-run';

type Busy = 'pause' | 'resume' | 'remove';

@Component({
  imports: [
    Badge,
    Dialog,
    Icon,
    LoadError,
    NgTemplateOutlet,
    NexusRunCard,
    Page,
    PastRuns,
    RouterLink,
  ],
  template: `
    <nx-page heading="Programado" [back]="{ path: '/nexus', label: 'Nexus' }">
      @if (details(); as schedule) {
        <div action class="actions wide-only">
          <ng-container [ngTemplateOutlet]="actions" [ngTemplateOutletContext]="{ schedule }" />
        </div>
      }
      @if (details(); as schedule) {
        <div class="columns">
          <div class="column">
            @if (schedule.shown; as shown) {
              <nx-nexus-run
                [run]="shown"
                [action]="shown.action ?? schedule.action"
                [path]="path()"
                (changed)="changed($event)"
                (stale)="reload()"
              />
            } @else {
              <ng-container [ngTemplateOutlet]="info" [ngTemplateOutletContext]="{ schedule }" />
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
          <div class="column">
            @if (schedule.shown) {
              <ng-container [ngTemplateOutlet]="info" [ngTemplateOutletContext]="{ schedule }" />
            }
            @if (schedule.past.length) {
              <section class="column" [class.wide-only]="schedule.shown">
                <nx-past-runs
                  [runs]="schedule.past"
                  path="/nexus/history"
                  historyPath="/nexus/history"
                  [query]="{ period: 'year' }"
                />
              </section>
            }
          </div>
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
    <ng-template #info let-schedule="schedule">
      <div class="card">
        <div class="identity-row">
          <span class="tile large"><nx-icon name="package" [size]="21" /></span>
          <span class="lines">
            <span class="label-main">Nexus</span>
            <span class="label-sub">{{ schedule.what }}</span>
          </span>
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
        <button class="button" type="button" [disabled]="busy()" (click)="pause()">
          <nx-icon [name]="busy() === 'pause' ? 'spinner' : 'pause'" [size]="18" />
          Pausar
        </button>
      } @else if (schedule.status === 'paused') {
        <button class="button primary" type="button" [disabled]="busy()" (click)="resume()">
          <nx-icon [name]="busy() === 'resume' ? 'spinner' : 'play'" [size]="18" />
          Reanudar
        </button>
      }
      <a class="button" [routerLink]="['/nexus/schedules', id(), 'edit']">
        <nx-icon name="edit" [size]="18" />
        {{ schedule.status === 'done' ? 'Reprogramar' : 'Editar' }}
      </a>
      <button class="button ghost" type="button" [disabled]="busy()" (click)="asking.set(true)">
        <nx-icon name="trash" [size]="18" />
        Borrar
      </button>
    </ng-template>
    @if (asking() && details(); as schedule) {
      <nx-dialog label="Borrar programado" (closed)="asking.set(false)">
        <h2>¿Borrar este programado?</h2>
        <strong>{{ schedule.what }}</strong>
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
export class NexusSchedulePage {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);

  readonly id = input.required<string>();
  protected readonly asking = signal(false);
  protected readonly busy = signal<Busy | false>(false);
  protected readonly schedule = createLoader(() =>
    this.api.get<NexusScheduleWithRuns>(this.path()),
  );

  protected readonly details = computed(() => {
    const schedule = this.schedule.value();
    if (!schedule) return undefined;
    const { run, runs } = schedule;
    const shown = run && isRecent(run) ? run : undefined;
    return {
      ...schedule,
      what: actionNames[schedule.action],
      moment: momentOf(schedule),
      facts: factsOf(schedule),
      conditions: conditionsOf(schedule),
      shown,
      past: [...(run && !shown ? [run] : []), ...runs].map((one) => ({
        id: one.id,
        day: shortDayOf(one),
        version: one.createdVersionAt || one.deployedAt ? one.version : null,
        outcome: outcomeOf(one),
      })),
    };
  });

  constructor() {
    effect((onCleanup) => {
      const run = this.schedule.value()?.run;
      if (!run?.unfinished) return;
      const timer = setInterval(() => void this.schedule.load(), refreshOf(run));
      onCleanup(() => clearInterval(timer));
    });
  }

  protected changed(schedule: NexusScheduleWithRuns) {
    this.schedule.set(schedule);
  }

  protected reload() {
    return this.schedule.load();
  }

  protected pause() {
    return this.act('pause', async (identity) => {
      this.schedule.set(
        await this.api.post<NexusScheduleWithRuns>(`${this.path()}/pause`, undefined, { identity }),
      );
      this.toasts.show('En pausa');
    });
  }

  protected resume() {
    return this.act('resume', async (identity) => {
      this.schedule.set(
        await this.api.post<NexusScheduleWithRuns>(`${this.path()}/resume`, undefined, {
          identity,
        }),
      );
      this.toasts.show('Reanudado');
    });
  }

  protected async remove() {
    await this.act('remove', async (identity) => {
      await this.api.delete(this.path(), { identity });
      await this.router.navigateByUrl('/nexus');
      this.toasts.show('Programado borrado');
    });
    this.asking.set(false);
  }

  private async act(busy: Busy, act: (identity?: Identity) => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(busy);
    try {
      if ((await this.confirmation.launch(act)) === cancelled) return;
    } catch (error) {
      this.toasts.show(nexusProblem(error), 'bad');
      void this.schedule.load();
    } finally {
      this.busy.set(false);
    }
  }

  protected path() {
    return `/admin/nexus/schedules/${encodeURIComponent(this.id())}`;
  }
}
