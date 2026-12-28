import { Component, inject, signal } from '@angular/core';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Toggle } from '../ui/toggle';
import { nexusProblem } from './nexus';
import { RuleHours } from './rule-hours';
import { type NexusRules, RULES_PATH } from './rules';

@Component({
  imports: [LoadError, Page, RuleHours, Toggle],
  template: `
    <nx-page heading="Reglas" [back]="{ path: '/nexus', label: 'Nexus' }">
      @if (rules.value(); as current) {
        <ul class="nexus-rules">
          <li class="card rule">
            <nx-toggle
              label="Sin desplegar en fin de semana"
              [checked]="current.avoidWeekends"
              [disabled]="busy()"
              (checkedChange)="save({ avoidWeekends: $event })"
            />
          </li>
          <li class="card rule">
            <nx-toggle
              [label]="'Sin desplegar a partir de las ' + current.closesAt"
              [checked]="current.avoidHours"
              [disabled]="busy()"
              (checkedChange)="save({ avoidHours: $event })"
            />
            <div class="spread">
              <span class="muted">Hasta las {{ current.opensAt }}</span>
              <button
                class="button ghost"
                type="button"
                [disabled]="busy()"
                (click)="editing.set(true)"
              >
                <span>Editar<span class="visually-hidden"> horas</span></span>
              </button>
            </div>
          </li>
        </ul>
        @if (editing()) {
          <nx-rule-hours
            [rules]="current"
            [busy]="busy()"
            (saved)="save($event)"
            (closed)="editing.set(false)"
          />
        }
      } @else if (rules.failure()) {
        <nx-load-error (retry)="rules.load()" />
      } @else {
        <div class="nexus-rules" role="status" aria-label="Cargando">
          <span class="skeleton rule-line"></span>
          <span class="skeleton rule-block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class NexusRulesPage {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);

  protected readonly busy = signal(false);
  protected readonly editing = signal(false);
  protected readonly rules = createLoader(() => this.api.get<NexusRules>(RULES_PATH));

  protected async save(changes: Partial<NexusRules>) {
    const before = this.rules.value();
    if (!before || this.busy()) return;
    const wanted = { ...before, ...changes };
    this.busy.set(true);
    this.rules.set(wanted);
    try {
      const saved = await this.confirmation.guard(() =>
        this.api.put<NexusRules>(RULES_PATH, wanted),
      );
      if (saved === cancelled) {
        this.rules.set(before);
        return;
      }
      this.rules.set(saved);
      this.editing.set(false);
      this.toasts.show('Regla guardada');
    } catch (error) {
      this.rules.set(before);
      this.toasts.show(nexusProblem(error), 'bad');
    } finally {
      this.busy.set(false);
    }
  }
}
