import { Component, input, output } from '@angular/core';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { device } from './device';

export type Step = { text: string; icon: IconName };

export const installSteps: Step[] = [
  { text: 'Compartir', icon: 'share' },
  { text: 'Añadir a pantalla de inicio', icon: 'add' },
  { text: 'Añadir', icon: 'check' },
];

export const installTitle = `Instalar en el ${device.name}`;

@Component({
  selector: 'nx-steps-dialog',
  imports: [Dialog, Icon],
  template: `
    <nx-dialog [label]="heading()" (closed)="closed.emit()">
      <h2>{{ heading() }}</h2>
      <ol class="install-steps">
        @for (step of steps(); track step.text) {
          <li>
            <span class="step-number" aria-hidden="true">{{ $index + 1 }}</span>
            <span class="lines">{{ step.text }}</span>
            <nx-icon [name]="step.icon" [size]="24" />
          </li>
        }
      </ol>
      <button class="button primary wide" type="button" (click)="closed.emit()">Entendido</button>
    </nx-dialog>
  `,
})
export class StepsDialog {
  readonly heading = input.required<string>();
  readonly steps = input.required<Step[]>();
  readonly closed = output<void>();
}
