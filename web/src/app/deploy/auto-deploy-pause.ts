import { Component, inject, input, output, signal } from '@angular/core';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { deploymentProblem } from './wording';

@Component({
  selector: 'nx-auto-deploy-pause',
  imports: [NeedsConnection, Icon],
  template: `
    <div class="card paused wait">
      <p class="identity-row">
        <nx-icon name="pause" [weight]="2" />
        <strong>Despliegue automático en pausa</strong>
      </p>
      <button nxNeedsConnection class="button" type="button" [disabled]="busy()" (click)="resume()">
        <nx-icon [name]="busy() ? 'spinner' : 'retry'" [size]="18" />
        Reanudar
      </button>
    </div>
  `,
})
export class AutoDeployPause {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly confirmation = inject(Confirmation);
  readonly componentId = input.required<string>();
  readonly provider = input.required<string>();
  readonly resumed = output<void>();
  protected readonly busy = signal(false);

  protected async resume() {
    this.busy.set(true);
    try {
      const done = await this.confirmation.guard(() =>
        this.api.post(`/components/${this.componentId()}/auto-deploy/resume`),
      );
      if (done === cancelled) return;
      this.toasts.show('Despliegue automático reanudado');
      this.resumed.emit();
    } catch (error) {
      this.toasts.show(deploymentProblem(error, this.provider()), 'bad');
    } finally {
      this.busy.set(false);
    }
  }
}
