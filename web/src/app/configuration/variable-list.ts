import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { relativeDay } from '../core/text';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { changeLabels, isSet, type Variable } from './configuration';
import { VariableValue } from './variable-value';

@Component({
  selector: 'nx-variable-list',
  imports: [Badge, Icon, NeedsConnection, RouterLink, VariableValue],
  template: `
    <section class="column has-table" [attr.aria-label]="heading()">
      <h2>{{ heading() }}</h2>
      <ul class="list">
        @for (variable of rows(); track variable.name) {
          <li class="row variable">
            <span class="lines">
              <strong class="mono variable-name">{{ variable.name }}</strong>
              <span class="variable-value">
                <nx-variable-value [variable]="variable" [missing]="variable.missing" />
                @if (variable.change; as change) {
                  <nx-badge class="plain-badge" kind="new">{{ labels[change] }}</nx-badge>
                }
              </span>
            </span>
            <a
              nxNeedsConnection
              class="icon-button"
              routerLink="."
              [queryParams]="{ variable: variable.name }"
              queryParamsHandling="merge"
              [attr.aria-label]="'Editar ' + variable.name"
            >
              <nx-icon name="edit" [size]="20" />
            </a>
          </li>
        }
      </ul>
      <table class="table variables" [attr.aria-label]="heading()">
        <thead>
          <tr>
            <th scope="col" class="col-name">Nombre</th>
            <th scope="col">Valor</th>
            <th scope="col" class="col-date">Cambio</th>
            <th scope="col" class="col-actions"><span class="visually-hidden">Acciones</span></th>
          </tr>
        </thead>
        <tbody>
          @for (variable of rows(); track variable.name) {
            <tr>
              <th scope="row" class="mono variable-name">{{ variable.name }}</th>
              <td>
                <span class="variable-value">
                  <nx-variable-value [variable]="variable" [missing]="variable.missing" />
                  @if (variable.change; as change) {
                    <nx-badge class="plain-badge" kind="new">{{ labels[change] }}</nx-badge>
                  }
                </span>
              </td>
              <td class="muted">{{ variable.when }}</td>
              <td>
                <a
                  nxNeedsConnection
                  class="icon-button"
                  routerLink="."
                  [queryParams]="{ variable: variable.name }"
                  queryParamsHandling="merge"
                  [attr.aria-label]="'Editar ' + variable.name"
                >
                  <nx-icon name="edit" [size]="20" />
                </a>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </section>
  `,
})
export class VariableList {
  readonly heading = input.required<string>();
  readonly variables = input.required<Variable[]>();
  readonly missing = input.required<string[]>();
  readonly dates = input<Map<string, string>>();
  protected readonly labels = changeLabels;

  protected readonly rows = computed(() =>
    this.variables().map((variable) => ({
      ...variable,
      missing: !isSet(variable) && this.missing().includes(variable.name) && !variable.change,
      when: this.whenOf(variable),
    })),
  );

  private whenOf({ name, change }: Variable) {
    if (change) return 'Ahora';
    const date = this.dates()?.get(name);
    return date ? relativeDay(date) : '';
  }
}
