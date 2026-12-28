import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { Attempt } from '../access/attempt';
import { Api } from '../core/api';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { SelectField } from '../ui/select-field';
import { SubmitButton } from '../ui/submit-button';
import { type Rule, type RuleChange, type RuleKind, ruleNames } from './rule';
import type { ScheduleTarget } from './schedule';

@Component({
  selector: 'nx-rule-dialog',
  imports: [Dialog, Field, Icon, Note, Segments, SelectField, SubmitButton],
  template: `
    <nx-dialog [label]="title()" (closed)="closed.emit()">
      <h2>{{ title() }}</h2>
      <form (submit)="$event.preventDefault(); save()">
        @if (attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        <nx-select-field
          label="Regla"
          [options]="kinds"
          [(value)]="kind"
          [disabled]="attempt.busy()"
        />
        @if (hasHours()) {
          <div class="halves">
            <nx-field label="Desde" kind="time" [(value)]="closesAt" [disabled]="attempt.busy()" />
            <nx-field
              label="Hasta"
              kind="time"
              [(value)]="opensAt"
              [error]="isSame() ? 'Distinta de las ' + closesAt() : undefined"
              [disabled]="attempt.busy()"
            />
          </div>
        }
        <nx-segments
          label="Proyectos"
          [options]="scopes"
          [(value)]="scope"
          [disabled]="attempt.busy()"
        />
        @if (scope() === 'some') {
          @if (components().length > 0) {
            <ul class="list choices">
              @for (component of components(); track component.id) {
                <li>
                  <label>
                    <input
                      type="checkbox"
                      [checked]="chosen().has(component.id)"
                      [disabled]="attempt.busy()"
                      (change)="toggle(component.id)"
                    />
                    {{ component.name }}
                  </label>
                </li>
              }
            </ul>
          } @else if (targets.failure()) {
            <nx-note kind="bad">
              No se ha podido cargar
              <button action class="button" type="button" (click)="targets.load()">
                Reintentar
              </button>
            </nx-note>
          } @else if (targets.value()) {
            <p class="muted">Sin proyectos</p>
          } @else {
            <span class="skeleton half-block"></span>
          }
        }
        <div class="actions">
          @if (rule()) {
            <button
              class="button ghost"
              type="button"
              [disabled]="attempt.busy()"
              (click)="remove()"
            >
              <nx-icon name="trash" [size]="18" />
              Quitar
            </button>
          } @else {
            <button class="button" type="button" (click)="closed.emit()">Cancelar</button>
          }
          <button
            nxSubmit
            class="grow"
            busyLabel="Guardando"
            [busy]="attempt.busy()"
            [disabled]="!valid()"
          >
            {{ rule() ? 'Guardar' : 'Añadir' }}
          </button>
        </div>
      </form>
    </nx-dialog>
  `,
})
export class RuleDialog {
  private readonly api = inject(Api);
  readonly rule = input<Rule>();
  readonly closed = output<void>();
  readonly changed = output<RuleChange>();

  protected readonly title = computed(() => (this.rule() ? 'Editar regla' : 'Añadir regla'));
  protected readonly kinds = (Object.keys(ruleNames) as RuleKind[]).map((value) => ({
    value,
    label: ruleNames[value],
  }));
  protected readonly scopes = [
    { value: 'all', label: 'Todos' },
    { value: 'some', label: 'Elegir' },
  ] as const;
  protected readonly attempt = new Attempt();
  protected readonly kind = linkedSignal<RuleKind>(() => this.rule()?.kind ?? 'ciPassed');
  protected readonly hasHours = computed(() => this.kind() === 'noProInHours');
  protected readonly closesAt = linkedSignal(() => this.rule()?.closesAt ?? '20:00');
  protected readonly opensAt = linkedSignal(() => this.rule()?.opensAt ?? '08:00');
  protected readonly isSame = computed(
    () => !!this.closesAt() && this.closesAt() === this.opensAt(),
  );
  protected readonly scope = linkedSignal<'all' | 'some'>(() =>
    this.rule()?.components ? 'some' : 'all',
  );
  protected readonly chosen = linkedSignal(
    () => new Set((this.rule()?.components ?? []).map(({ id }) => id)),
  );
  protected readonly targets = createLoader(() =>
    this.api.get<ScheduleTarget[]>('/schedules/targets'),
  );
  protected readonly components = computed(() => {
    const own = this.rule()?.components ?? [];
    const targets = this.targets.value();
    if (!targets) return [];
    const known = new Set(targets.map(({ id }) => id));
    return [...targets, ...own.filter(({ id }) => !known.has(id))];
  });
  protected readonly valid = computed(
    () =>
      (this.scope() === 'all' || this.chosen().size > 0) &&
      (!this.hasHours() || (!!this.closesAt() && !!this.opensAt() && !this.isSame())),
  );

  protected toggle(id: string) {
    const chosen = new Set(this.chosen());
    if (!chosen.delete(id)) chosen.add(id);
    this.chosen.set(chosen);
  }

  protected async save() {
    if (!this.valid()) return;
    const rule = this.rule();
    const request = {
      kind: this.kind(),
      enabled: rule?.enabled ?? true,
      ...(this.hasHours() && { closesAt: this.closesAt(), opensAt: this.opensAt() }),
      componentIds: this.scope() === 'all' ? null : [...this.chosen()],
    };
    const saved = await this.attempt.run(() =>
      rule ? this.api.put(`/rules/${rule.id}`, request) : this.api.post('/rules', request),
    );
    if (saved) this.changed.emit(rule ? 'saved' : 'added');
  }

  protected async remove() {
    const rule = this.rule();
    if (rule && (await this.attempt.run(() => this.api.delete(`/rules/${rule.id}`)))) {
      this.changed.emit('removed');
    }
  }
}
