import { Component, computed, inject, input, output } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Dot } from '../deploy/dot';
import type { Action } from '../schedules/schedule';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { createLauncher } from './launcher';
import { ReturnButton } from './return-button';
import { RunDecisions } from './run-decisions';
import {
  badgeOf,
  dayOf,
  type NexusRun,
  type NexusScheduleWithRuns,
  noteOf,
  stepsOf,
} from './schedule';

const onlyWhileCurrent: NexusRun['state'][] = [
  'waiting',
  'looking',
  'approval',
  'review',
  'failed',
  'retired',
];

/** One time that a schedule of Nexus has run, with what can still be done about it. */
@Component({
  selector: 'nx-nexus-run',
  imports: [Badge, Dot, Icon, Note, ReturnButton, RouterLink, RunDecisions],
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
        @case ('looking')
        @case ('approval') {
          <nx-run-decisions
            [canDeploy]="shown.state !== 'looking'"
            [path]="path() + '/runs/' + shown.id"
            (changed)="changed.emit($event)"
            (stale)="stale.emit()"
          />
        }
        @case ('deploying') {
          <div class="run-actions">
            <a class="button" [routerLink]="['/nexus/deployments', shown.deploymentId]">Ver despliegue</a>
          </div>
        }
        @case ('deployed') {
          @if (shown.previousVersion && shown.installed) {
            <nx-return-button [version]="shown.previousVersion" (stale)="stale.emit()" />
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
            <button class="button primary" type="button" [disabled]="busy()" (click)="repeat()">
              <nx-icon [name]="busy() ? 'spinner' : 'reload'" [size]="18" />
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
  `,
})
export class NexusRunCard {
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  readonly run = input.required<NexusRun>();
  readonly action = input.required<Action>();
  /** Its schedule in the API. */
  readonly path = input.required<string>();
  /** Whether something can still be decided about it. */
  readonly current = input(true);
  readonly changed = output<NexusScheduleWithRuns>();
  readonly stale = output<void>();

  private readonly launcher = createLauncher<'repeat'>(() => this.stale.emit());
  protected readonly busy = this.launcher.busy;
  protected readonly day = computed(() => dayOf(this.run()));
  protected readonly badge = computed(() => badgeOf(this.run()));
  protected readonly note = computed(() => noteOf(this.run(), { action: this.action() }));
  protected readonly steps = computed(() => stepsOf(this.run(), { action: this.action() }));
  /** What came later may have replaced it, and then it can only be looked at. */
  protected readonly actionable = computed(() => {
    const { state } = this.run();
    return this.current() || !onlyWhileCurrent.includes(state) ? state : undefined;
  });

  protected repeat() {
    return this.launcher.launch('repeat', async (identity) => {
      const changed = await this.api.post<NexusScheduleWithRuns>(
        `${this.path()}/runs/${this.run().id}/repeat`,
        undefined,
        { identity },
      );
      this.changed.emit(changed);
      const { state, deploymentId } = changed.run ?? {};
      if (state === 'deploying' && deploymentId) {
        await this.router.navigate(['/nexus/deployments', deploymentId]);
      }
    });
  }
}
