import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, type Identity } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import type { ComponentDetails } from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { type Release, ReleaseSheet } from '../deploy/release-sheet';
import { deploymentProblem } from '../deploy/wording';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import {
  badgeOfRun,
  noteOfRun,
  type Run,
  type RunState,
  type ScheduleWithRuns,
  stepsOf,
} from './run';
import { capitalize, dayName, fullDay, localDay, type Schedule } from './schedule';

type Busy = 'deploy' | 'skip' | 'repeat' | 'retry' | 'release';

const onlyWhileCurrent: RunState[] = [
  'waiting',
  'looking',
  'approval',
  'review',
  'failed',
  'retired',
];

/** One time that a schedule creates a version, with what can still be done about it. */
@Component({
  selector: 'nx-schedule-run',
  imports: [Badge, Dot, Icon, NeedsConnection, Note, ReleaseSheet, RouterLink],
  template: `
    @let current = run();
    @if (note(); as note) {
      <nx-note [kind]="note.kind">{{ note.text }}</nx-note>
    }
    <section class="card schedule-run" [attr.aria-label]="day()">
      <div class="spread">
        <span class="muted">{{ day() }}</span>
        <nx-badge [kind]="badge().kind" [icon]="badge().icon">{{ badge().label }}</nx-badge>
      </div>
      <p class="from-to mono">
        @if (current.previousTag; as previous) {
          @if (current.tag) {
            <span class="muted">{{ previous }}</span>
            <nx-icon name="chevron" [size]="16" />
          } @else {
            <strong>{{ previous }}</strong>
          }
        }
        @if (current.tag) {
          <strong>{{ current.tag }}</strong>
        }
      </p>
      @if (steps().length) {
        <ul class="run-steps">
          @for (step of steps(); track step.name) {
            <li [class.muted]="step.status === 'waiting'">
              <nx-dot [status]="step.status" />
              <span class="lines">{{ step.name }}</span>
              <span class="run-detail" [class]="step.status">{{ step.detail }}</span>
            </li>
          }
        </ul>
      }
      @switch (actionable()) {
        @case ('waiting')
        @case ('approval') {
          <div class="run-actions">
            <button nxNeedsConnection class="button primary" type="button" [disabled]="busy()" (click)="decide('deploy')">
              <nx-icon [name]="busy() === 'deploy' ? 'spinner' : 'rocket'" [size]="18" />
              Desplegar ahora
            </button>
            <button nxNeedsConnection class="button" type="button" [disabled]="busy()" (click)="decide('skip')">
              No desplegar
            </button>
          </div>
        }
        @case ('looking') {
          <div class="run-actions">
            <button nxNeedsConnection class="button" type="button" [disabled]="busy()" (click)="decide('skip')">
              No desplegar
            </button>
          </div>
        }
        @case ('pending') {
          <div class="run-actions">
            <a nxNeedsConnection class="button primary" [routerLink]="['/operations', current.deployment!.id]">
              Revisar {{ current.tag }}
            </a>
          </div>
        }
        @case ('deploying') {
          @if (current.deployment?.url; as url) {
            <div class="run-actions">
              <a nxNeedsConnection class="button" [href]="url" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Ver en GitHub
              </a>
            </div>
          }
        }
        @case ('deployed') {
          @if (current.returnTo) {
            <div class="run-actions">
              <button nxNeedsConnection class="button" type="button" [disabled]="busy()" (click)="goBack()">
                <nx-icon [name]="busy() ? 'spinner' : 'retry'" [size]="18" />
                Volver a {{ current.previousTag }}
              </button>
            </div>
          }
        }
        @case ('retired') {
          @if (current.action !== 'deploy') {
            <div class="run-actions">
              <button nxNeedsConnection class="button" type="button" [disabled]="busy()" (click)="deployAgain()">
                <nx-icon [name]="busy() ? 'spinner' : 'rocket'" [size]="18" />
                Desplegar {{ current.tag }}
              </button>
            </div>
          }
        }
        @case ('review') {
          <div class="run-actions">
            <a
              nxNeedsConnection
              class="button primary"
              [routerLink]="rehearsal()"
              [queryParams]="{ level: 'major' }"
            >
              Revisar {{ current.tag }}
            </a>
          </div>
        }
        @case ('failed') {
          <div class="run-actions">
            @if (current.deployment; as deployment) {
              <button nxNeedsConnection class="button primary" type="button" [disabled]="busy()" (click)="retry(deployment.id)">
                <nx-icon [name]="busy() ? 'spinner' : 'reload'" [size]="18" />
                Reintentar
              </button>
              @if (deployment.url; as url) {
                <a nxNeedsConnection class="button" [href]="url" target="_blank" rel="noopener">
                  <nx-icon name="external" [size]="18" />
                  Ver en GitHub
                </a>
              }
            } @else if (current.action !== 'deploy') {
              @if (rehearsalTells()) {
                <a nxNeedsConnection class="button primary" [routerLink]="rehearsal()">Ver ensayo</a>
              }
              <button
                nxNeedsConnection
                class="button"
                [class.primary]="!rehearsalTells()"
                type="button"
                [disabled]="busy()"
                (click)="decide('repeat')"
              >
                <nx-icon [name]="busy() ? 'spinner' : 'reload'" [size]="18" />
                {{ current.taggedAt ? 'Reintentar' : 'Volver a ensayar' }}
              </button>
            }
          </div>
        }
      }
    </section>
    @if (release(); as chosen) {
      <nx-release-sheet
        [component]="component()!"
        [release]="chosen"
        (closed)="leave()"
        (finished)="leave()"
      />
    }
  `,
})
export class ScheduleRun {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);

  readonly run = input.required<Run>();
  readonly schedule = input.required<Omit<Schedule, 'run'>>();
  /** Whether something can still be decided about it. */
  readonly current = input(true);
  readonly changed = output<ScheduleWithRuns>();
  /** Something has been launched outside the schedule itself. */
  readonly stale = output<void>();

  protected readonly busy = signal<Busy | false>(false);
  protected readonly component = signal<ComponentDetails | undefined>(undefined);
  protected readonly release = signal<Release | undefined>(undefined);
  protected readonly badge = computed(() =>
    this.run().state === 'returning'
      ? { ...badgeOfRun(this.run()), label: `Volviendo a ${this.run().previousTag}` }
      : badgeOfRun(this.run()),
  );
  /** What came later may have replaced it, and then it can only be looked at. */
  protected readonly actionable = computed(() => {
    const { state } = this.run();
    return this.current() || !onlyWhileCurrent.includes(state) ? state : undefined;
  });
  protected readonly note = computed(() => noteOfRun(this.run()));
  protected readonly steps = computed(() => stepsOf(this.run(), this.schedule()));
  protected readonly day = computed(() => {
    const { plannedAt } = this.run();
    const name = capitalize(dayName(plannedAt));
    const [, date] = fullDay(localDay(new Date(plannedAt))).split(', ');
    return /\d/.test(name) ? name : `${name}, ${date}`;
  });
  protected readonly rehearsal = computed(
    () => `/components/${this.schedule().componentId}/versions/new`,
  );
  protected readonly rehearsalTells = computed(() => {
    const { taggedAt, reason } = this.run();
    return (
      !taggedAt &&
      ['conflict', 'ciFailed', 'ciRunning', 'tagWorkflow', 'taken'].includes(reason ?? '')
    );
  });

  protected decide(decision: 'deploy' | 'skip' | 'repeat') {
    const { id } = this.schedule();
    return this.act(decision, async (identity) =>
      this.changed.emit(
        await this.api.post<ScheduleWithRuns>(
          `/schedules/${encodeURIComponent(id)}/runs/${this.run().id}/${decision}`,
          undefined,
          { identity },
        ),
      ),
    );
  }

  protected retry(operationId: string) {
    return this.act('retry', async (identity) => {
      await this.api.post(
        `/operations/${operationId}/retry`,
        { confirmation: 'PRO' },
        { identity },
      );
      this.stale.emit();
    });
  }

  protected goBack() {
    const { returnTo, previousTag } = this.run();
    if (!returnTo) return undefined;
    return this.open({
      purpose: 'return',
      ...(previousTag && { name: previousTag }),
      request: { environment: this.run().environment, returnTo },
    });
  }

  protected deployAgain() {
    const { tag } = this.run();
    return (
      tag && this.open({ purpose: 'deploy', name: tag, request: { environment: 'pro', ref: tag } })
    );
  }

  protected leave() {
    this.release.set(undefined);
    this.stale.emit();
  }

  private open(release: Release) {
    return this.act('release', async () => {
      const { componentId } = this.schedule();
      this.component.set(await this.api.get<ComponentDetails>(`/components/${componentId}`));
      this.release.set(release);
    });
  }

  private async act(busy: Busy, act: (identity?: Identity) => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(busy);
    try {
      if ((await this.confirmation.launch(act)) === cancelled) return;
    } catch (error) {
      this.toasts.show(deploymentProblem(error, 'GitHub'), 'bad');
      this.stale.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
