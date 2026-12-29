import { Component, inject, input, output } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import { Icon } from '../ui/icon';
import { createLauncher } from './launcher';
import type { NexusScheduleWithRuns } from './schedule';

type Decision = 'deploy' | 'skip';

/** What can be decided about something that waits to be deployed. */
@Component({
  selector: 'nx-run-decisions',
  imports: [Icon],
  template: `
    <div class="run-actions">
      @if (canDeploy()) {
        <button class="button primary" type="button" [disabled]="busy()" (click)="decide('deploy')">
          <nx-icon [name]="busy() === 'deploy' ? 'spinner' : 'rocket'" [size]="18" />
          Desplegar ahora
        </button>
      }
      <button class="button" type="button" [disabled]="busy()" (click)="decide('skip')">
        No desplegar
      </button>
    </div>
  `,
})
export class RunDecisions {
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  /** The run in the API. */
  readonly path = input.required<string>();
  readonly canDeploy = input(true);
  readonly changed = output<NexusScheduleWithRuns>();
  readonly stale = output<void>();

  private readonly launcher = createLauncher<Decision>(() => this.stale.emit());
  protected readonly busy = this.launcher.busy;

  protected decide(decision: Decision) {
    return this.launcher.launch(decision, async (identity) => {
      const changed = await this.api.post<NexusScheduleWithRuns>(
        `${this.path()}/${decision}`,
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
