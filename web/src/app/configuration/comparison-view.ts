import { Component, computed, input } from '@angular/core';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import { type Comparison, type Configuration, compare, environmentNames } from './configuration';
import { VariableValue } from './variable-value';

const labels: Partial<Record<Comparison['state'], string>> = {
  different: 'Distinta',
  same: 'Igual',
  missingInPre: 'Falta en PRE',
  missingInPro: 'Falta en PRO',
};

@Component({
  selector: 'nx-comparison-view',
  imports: [Badge, EnvironmentTag, VariableValue],
  template: `
    <section class="has-table" aria-label="Comparar">
      <ul class="list">
        @for (row of rows(); track row.name) {
          <li class="compared">
            <span class="identity-row">
              <strong class="lines mono variable-name">{{ row.name }}</strong>
              @if (row.label; as label) {
                <nx-badge [class.plain-badge]="!row.required" [kind]="row.required ? 'bad' : 'off'" icon="warning">{{ label }}</nx-badge>
              }
            </span>
            @for (name of environments; track name) {
              <span class="variable-value">
                <nx-environment-tag [name]="name" />
                <nx-variable-value [variable]="row[name]" />
              </span>
            }
          </li>
        }
      </ul>
      <table class="table variables compared" aria-label="Comparar">
        <thead>
          <tr>
            <th scope="col" class="col-name">Nombre</th>
            <th scope="col"><nx-environment-tag name="pre" /></th>
            <th scope="col"><nx-environment-tag name="pro" /></th>
            <th scope="col" class="col-comparison">Estado</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.name) {
            <tr>
              <th scope="row" class="mono variable-name">{{ row.name }}</th>
              @for (name of environments; track name) {
                <td><nx-variable-value [variable]="row[name]" /></td>
              }
              <td>
                @if (row.label; as label) {
                  <nx-badge [class.plain-badge]="!row.required" [kind]="row.required ? 'bad' : 'off'" icon="warning">{{ label }}</nx-badge>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    </section>
  `,
})
export class ComparisonView {
  readonly pre = input.required<Configuration>();
  readonly pro = input.required<Configuration>();
  protected readonly environments = environmentNames;
  protected readonly rows = computed(() =>
    compare(this.pre(), this.pro()).map((row) => ({ ...row, label: labels[row.state] })),
  );
}
