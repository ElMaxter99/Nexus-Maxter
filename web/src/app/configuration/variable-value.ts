import { Component, input } from '@angular/core';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { SECRET_MASK, type Variable } from './configuration';

@Component({
  selector: 'nx-variable-value',
  imports: [Badge, Icon],
  template: `
    @let shown = variable();
    @if (!shown || shown.kind === 'none') {
      @if (!shown?.change) {
        <span class="alarming">Sin valor</span>
      }
      @if (missing()) {
        <nx-badge kind="bad" icon="warning">Falta</nx-badge>
      }
    } @else if (shown.value !== undefined) {
      <span class="mono" [class.file-value]="shown.kind === 'secret'">{{ shown.value }}</span>
      @if (shown.kind === 'secret' && left()) {
        <span class="mono countdown">{{ left() }} s</span>
      }
    } @else if (shown.hidden) {
      <span class="concealed"><nx-icon name="lock" [size]="16" /> Oculto</span>
    } @else {
      <span class="mono" aria-hidden="true">{{ mask }}</span>
      <span class="visually-hidden">Secreto</span>
    }
  `,
})
export class VariableValue {
  readonly variable = input.required<Variable | undefined>();
  readonly missing = input(false);
  /** Seconds until an open secret is covered again. */
  readonly left = input(0);
  protected readonly mask = SECRET_MASK;
}
