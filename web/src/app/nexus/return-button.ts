import { Component, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import { Toasts } from '../core/toasts';
import { Icon } from '../ui/icon';
import { ConfirmVersion, type VersionChange } from './confirm-version';
import { createLauncher } from './launcher';
import type { NexusStatus } from './nexus';

/** Takes Nexus back to the version it had, once somebody has seen what goes away. */
@Component({
  selector: 'nx-return-button',
  imports: [ConfirmVersion, Icon],
  template: `
    <div class="run-actions">
      <button class="button" type="button" [disabled]="busy()" (click)="ask()">
        <nx-icon [name]="busy() ? 'spinner' : 'retry'" [size]="18" />
        Volver a {{ version() }}
      </button>
    </div>
    @if (returning(); as back) {
      <nx-confirm-version
        [from]="back.from"
        [change]="back.change"
        [busy]="!!busy()"
        (confirmed)="goBack(back.change.version)"
        (closed)="returning.set(undefined)"
      />
    }
  `,
})
export class ReturnButton {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);

  readonly version = input.required<string>();
  readonly stale = output<void>();

  private readonly launcher = createLauncher<'return'>(() => this.stale.emit());
  protected readonly busy = this.launcher.busy;
  protected readonly returning = signal<{ from: string; change: VersionChange } | undefined>(
    undefined,
  );

  protected ask() {
    return this.launcher.launch('return', async () => {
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
    await this.launcher.launch('return', async (identity) => {
      const { id } = await this.api.post<{ id: string }>(
        '/admin/nexus/deployments',
        { version },
        { identity },
      );
      await this.router.navigate(['/nexus/deployments', id]);
    });
    this.returning.set(undefined);
  }
}
