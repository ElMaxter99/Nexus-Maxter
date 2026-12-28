import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, type Identity } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { Dot } from '../deploy/dot';
import type { Action } from '../schedules/schedule';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { ConfirmVersion, type VersionChange } from './confirm-version';
import { type NexusStatus, nexusProblem } from './nexus';
import {
  badgeOf,
  dayOf,
  type NexusRun,
  type NexusScheduleWithRuns,
  noteOf,
  stepsOf,
} from './schedule';

type Decision = 'deploy' | 'skip' | 'repeat';

const onlyWhileCurrent: NexusRun['state'][] = [
  'waiting',
  'approval',
  'review',
  'failed',
  'retired',
];

/** One time that a schedule of Nexus has run, with what can still be done about it. */
@Component({
  selector: 'nx-nexus-run',
  imports: [Badge, ConfirmVersion, Dot, Icon, Note, RouterLink],
  template: `
    @let shown = run();
    @if (note(); as note) {
      <nx-note [kind]="note.kind">{{ note.text }}</nx-note>
    }
    <section class="card schedule-run" [attr.aria-label]="day()">
      <div class="spread">
        <span class="muted">{{ day() }}</span>
        <nx-badge [kind]="badge().kind" [icon]="badge().icon">{{
          badge().label
        }}</nx-badge>
      </div>
      @if (shown.version ?? shown.previousVersion; as version) {
        <p class="from-to mono">
          @if (shown.version && shown.previousVersion) {
            <span class="muted">{{ shown.previousVersion }}</span>
            <nx-icon name="chevron" [size]="16" />
          }
          <strong>{{ version }}</strong>
        </p>
      }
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
            <a class="button" [routerLink]="['/nexus/deployments', shown.deploymentId]">Ver despliegue</a>
          </div>
        }
        @case ('deployed') {
          @if (shown.previousVersion && shown.installed) {
            <div class="run-actions">
              <button class="button" type="button" [disabled]="busy()" (click)="askToReturn()">
                <nx-icon [name]="busy() === 'return' ? 'spinner' : 'retry'" [size]="18" />
                Volver a {{ shown.previousVersion }}
              </button>
            </div>
          }
        }
        @case ('retired') {
          <div class="run-actions">
            <a class="button" routerLink="/nexus" [queryParams]="{ confirm: true }">
              <nx-icon name="rocket" [size]="18" />
              Desplegar {{ shown.version }}
            </a>
          </div>
        }
        @case ('review') {
          <div class="run-actions">
            @if (shown.reason === 'irreversible') {
              <a class="button primary" routerLink="/nexus" [queryParams]="{ confirm: true }">
                Revisar {{ shown.version }}
              </a>
            } @else {
              <a class="button primary" routerLink="/nexus/new">Revisar {{ shown.version }}</a>
            }
          </div>
        }
        @case ('failed') {
          <div class="run-actions">
            <button class="button primary" type="button" [disabled]="busy()" (click)="decide('repeat')">
              <nx-icon [name]="busy() === 'repeat' ? 'spinner' : 'reload'" [size]="18" />
              Reintentar
            </button>
            @if (shown.url; as url) {
              <a class="button" [href]="url" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Ver en GitHub
              </a>
            }
          </div>
        }
      }
    </section>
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
export class NexusRunCard {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);

  readonly run = input.required<NexusRun>();
  readonly action = input.required<Action>();
  /** Its schedule in the API. */
  readonly path = input.required<string>();
  /** Whether something can still be decided about it. */
  readonly current = input(true);
  readonly changed = output<NexusScheduleWithRuns>();
  readonly stale = output<void>();

  protected readonly busy = signal<Decision | 'return' | false>(false);
  protected readonly returning = signal<{ from: string; change: VersionChange } | undefined>(
    undefined,
  );
  protected readonly day = computed(() => dayOf(this.run()));
  protected readonly badge = computed(() => badgeOf(this.run()));
  protected readonly note = computed(() => noteOf(this.run(), { action: this.action() }));
  protected readonly steps = computed(() => stepsOf(this.run(), { action: this.action() }));
  /** What came later may have replaced it, and then it can only be looked at. */
  protected readonly actionable = computed(() => {
    const { state } = this.run();
    return this.current() || !onlyWhileCurrent.includes(state) ? state : undefined;
  });

  protected decide(decision: Decision) {
    return this.act(decision, async (identity) => {
      const changed = await this.api.post<NexusScheduleWithRuns>(
        `${this.path()}/runs/${this.run().id}/${decision}`,
        undefined,
        { identity },
      );
      this.changed.emit(changed);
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

  private async act(busy: Decision | 'return', act: (identity?: Identity) => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(busy);
    try {
      if ((await this.confirmation.launch(act)) === cancelled) return;
    } catch (error) {
      this.toasts.show(nexusProblem(error), 'bad');
      this.stale.emit();
    } finally {
      this.busy.set(false);
    }
  }

  private follow(deployment: string) {
    return this.router.navigate(['/nexus/deployments', deployment]);
  }
}
