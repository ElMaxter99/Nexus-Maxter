import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, type Identity } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { Dot } from '../deploy/dot';
import { actionNames } from '../schedules/schedule';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { ConfirmVersion, type VersionChange } from './confirm-version';
import { type NexusStatus, nexusProblem } from './nexus';
import {
  badgeOf,
  conditionsOf,
  dayOf,
  factsOf,
  isRecent,
  momentOf,
  type NexusRun,
  type NexusScheduleWithRuns,
  noteOf,
  outcomeOf,
  shortDayOf,
  stepsOf,
} from './schedule';

const REFRESH_WHILE_STILL = 30_000;
const REFRESH_WHILE_RUNNING = 5_000;

type Decision = 'deploy' | 'skip' | 'repeat';
type Busy = Decision | 'pause' | 'resume' | 'remove' | 'return';

@Component({
  imports: [
    Badge,
    ConfirmVersion,
    Dialog,
    Dot,
    Icon,
    LoadError,
    NgTemplateOutlet,
    Note,
    Page,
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
              @let run = shown.run;
              @if (shown.note; as note) {
                <nx-note [kind]="note.kind">{{ note.text }}</nx-note>
              }
              <section class="card schedule-run" [attr.aria-label]="shown.day">
                <div class="spread">
                  <span class="muted">{{ shown.day }}</span>
                  <nx-badge [kind]="shown.badge.kind" [icon]="shown.badge.icon">{{
                    shown.badge.label
                  }}</nx-badge>
                </div>
                @if (run.version ?? run.previousVersion; as version) {
                  <p class="from-to mono">
                    @if (run.version && run.previousVersion) {
                      <span class="muted">{{ run.previousVersion }}</span>
                      <nx-icon name="chevron" [size]="16" />
                    }
                    <strong>{{ version }}</strong>
                  </p>
                }
                @if (shown.steps.length) {
                  <ul class="run-steps">
                    @for (step of shown.steps; track step.name) {
                      <li [class.muted]="step.status === 'waiting'">
                        <nx-dot [status]="step.status" />
                        <span class="lines">{{ step.name }}</span>
                        <span class="run-detail" [class]="step.status">{{ step.detail }}</span>
                      </li>
                    }
                  </ul>
                }
                @switch (run.state) {
                  @case ('waiting')
                  @case ('approval') {
                    <div class="run-actions">
                      <button class="button primary" type="button" [disabled]="busy()" (click)="decide('deploy')">
                        <nx-icon [name]="busy() === 'deploy' ? 'spinner' : 'rocket'" [size]="18" />
                        Desplegar ahora
                      </button>
                      <button class="button" type="button" [disabled]="busy()" (click)="decide('skip')">
                        No desplegar
                      </button>
                    </div>
                  }
                  @case ('deploying') {
                    <div class="run-actions">
                      <a class="button" [routerLink]="['/nexus/deployments', run.deploymentId]">Ver despliegue</a>
                    </div>
                  }
                  @case ('deployed') {
                    @if (run.previousVersion && run.installed) {
                      <div class="run-actions">
                        <button class="button" type="button" [disabled]="busy()" (click)="askToReturn()">
                          <nx-icon [name]="busy() === 'return' ? 'spinner' : 'retry'" [size]="18" />
                          Volver a {{ run.previousVersion }}
                        </button>
                      </div>
                    }
                  }
                  @case ('retired') {
                    <div class="run-actions">
                      <a class="button" routerLink="/nexus" [queryParams]="{ confirm: true }">
                        <nx-icon name="rocket" [size]="18" />
                        Desplegar {{ run.version }}
                      </a>
                    </div>
                  }
                  @case ('review') {
                    <div class="run-actions">
                      @if (run.reason === 'irreversible') {
                        <a class="button primary" routerLink="/nexus" [queryParams]="{ confirm: true }">
                          Revisar {{ run.version }}
                        </a>
                      } @else {
                        <a class="button primary" routerLink="/nexus/new">Revisar {{ run.version }}</a>
                      }
                    </div>
                  }
                  @case ('failed') {
                    <div class="run-actions">
                      <button class="button primary" type="button" [disabled]="busy()" (click)="decide('repeat')">
                        <nx-icon [name]="busy() === 'repeat' ? 'spinner' : 'reload'" [size]="18" />
                        Reintentar
                      </button>
                      @if (run.url; as url) {
                        <a class="button" [href]="url" target="_blank" rel="noopener">
                          <nx-icon name="external" [size]="18" />
                          Ver en GitHub
                        </a>
                      }
                    </div>
                  }
                }
              </section>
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
                <h2>Últimas veces</h2>
                <ul class="list past-runs">
                  @for (run of schedule.past; track run.id) {
                    <li>
                      <span class="muted">{{ run.day }}</span>
                      <span class="lines mono">{{ run.version }}</span>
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
    @if (returning(); as back) {
      <nx-confirm-version
        [from]="back.from"
        [change]="back.change"
        [busy]="busy() === 'return'"
        (confirmed)="goBack(back.change.version)"
        (closed)="returning.set(undefined)"
      />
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
  protected readonly returning = signal<{ from: string; change: VersionChange } | undefined>(
    undefined,
  );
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
      shown: shown && {
        run: shown,
        day: dayOf(shown),
        badge: badgeOf(shown),
        note: noteOf(shown, schedule),
        steps: stepsOf(shown, schedule),
      },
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

  protected decide(decision: Decision) {
    return this.act(decision, async (identity) => {
      const { run } = this.schedule.value() ?? {};
      const changed = await this.api.post<NexusScheduleWithRuns>(
        `${this.path()}/runs/${run?.id}/${decision}`,
        undefined,
        { identity },
      );
      this.schedule.set(changed);
      const { state, deploymentId } = changed.run ?? {};
      if (state === 'deploying' && deploymentId) await this.follow(deploymentId);
    });
  }

  protected askToReturn() {
    return this.act('return', async () => {
      const { previous, version: from } = await this.api.get<NexusStatus>('/admin/nexus');
      if (!previous) {
        this.toasts.show('Esa versión ya no se puede instalar', 'bad');
        return;
      }
      const { version, notes: removed } = previous;
      this.returning.set({
        from,
        change: { action: 'Volver', version, migrations: 0, reversible: true, removed },
      });
    });
  }

  protected async goBack(version: string) {
    await this.act('return', async (identity) => {
      const { id } = await this.api.post<{ id: string }>(
        '/admin/nexus/deployments',
        { version },
        { identity },
      );
      await this.follow(id);
    });
    this.returning.set(undefined);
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

  private follow(deployment: string) {
    return this.router.navigate(['/nexus/deployments', deployment]);
  }

  private path() {
    return `/admin/nexus/schedules/${encodeURIComponent(this.id())}`;
  }
}

const refreshOf = ({ state }: NexusRun) =>
  state === 'waiting' || state === 'approval' ? REFRESH_WHILE_STILL : REFRESH_WHILE_RUNNING;
