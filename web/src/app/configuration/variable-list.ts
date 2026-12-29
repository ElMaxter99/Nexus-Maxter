import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { relativeDay } from '../core/text';
import { Badge } from '../ui/badge';
import { CopyButton } from '../ui/copy-button';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { changeLabels, isSet, type Variable } from './configuration';
import { VariableValue } from './variable-value';

@Component({
  selector: 'nx-variable-list',
  imports: [Badge, CopyButton, Icon, NeedsConnection, NgTemplateOutlet, RouterLink, VariableValue],
  template: `
    <section class="column has-table" [attr.aria-label]="heading()">
      <h2>{{ heading() }}</h2>
      <ul class="list">
        @for (variable of rows(); track variable.name) {
          <li class="row variable">
            <span class="lines">
              <strong class="mono variable-name">{{ variable.name }}</strong>
              <span class="variable-value">
                <nx-variable-value [variable]="variable" [missing]="variable.missing" [left]="left()" />
                @if (variable.change; as change) {
                  <nx-badge class="plain-badge" kind="new">{{ labels[change] }}</nx-badge>
                }
              </span>
            </span>
            <ng-container [ngTemplateOutlet]="opening" [ngTemplateOutletContext]="{ $implicit: variable }" />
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
                  <nx-variable-value [variable]="variable" [missing]="variable.missing" [left]="left()" />
                  @if (variable.change; as change) {
                    <nx-badge class="plain-badge" kind="new">{{ labels[change] }}</nx-badge>
                  }
                </span>
              </td>
              <td class="muted">{{ variable.when }}</td>
              <td class="cell-actions">
                <ng-container [ngTemplateOutlet]="opening" [ngTemplateOutletContext]="{ $implicit: variable }" />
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
    <ng-template #opening let-variable>
      @if (variable.kind === 'secret' && !variable.hidden && canOpen()) {
        @if (variable.value !== undefined) {
          <nx-copy-button [compact]="true" [label]="'Copiar ' + variable.name" [text]="variable.value" />
          <button class="icon-button" type="button" [attr.aria-label]="'Tapar ' + variable.name" (click)="concealed.emit()">
            <nx-icon name="conceal" [size]="20" />
          </button>
        } @else {
          <button nxNeedsConnection class="icon-button" type="button" [attr.aria-label]="'Ver ' + variable.name" (click)="opened.emit(variable.name)">
            <nx-icon name="eye" [size]="20" />
          </button>
        }
      }
    </ng-template>
  `,
})
export class VariableList {
  readonly heading = input.required<string>();
  readonly variables = input.required<Variable[]>();
  readonly missing = input.required<string[]>();
  readonly dates = input<Map<string, string>>();
  readonly left = input(0);
  readonly canOpen = input(false);
  readonly opened = output<string>();
  readonly concealed = output<void>();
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
