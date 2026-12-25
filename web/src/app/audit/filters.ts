import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import { createLoader } from '../ui/loader';
import type { Option } from '../ui/select-field';
import { FilterSelect } from './filter-select';

const DAY = 86_400_000;

export const periodNames = {
  month: '30 días',
  today: 'Hoy',
  week: '7 días',
  quarter: '90 días',
  year: '1 año',
} as const;
export type Period = keyof typeof periodNames;

const days: Record<Exclude<Period, 'today'>, number> = {
  week: 7,
  month: 30,
  quarter: 90,
  year: 365,
};

export function startOf(period: string | undefined, now = new Date()) {
  if (period === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const length = days[(period ?? 'month') as keyof typeof days] ?? days.month;
  return new Date(now.getTime() - length * DAY);
}

export const optionsOf = (names: Record<string, string>): Option[] =>
  Object.entries(names).map(([value, label]) => ({ value, label }));

@Component({
  selector: 'nx-audit-filters',
  imports: [FilterSelect],
  template: `
    <nx-filter-select
      [label]="kindLabel()"
      [options]="kindOptions()"
      [value]="kind() ?? ''"
      (valueChange)="change({ kind: $event })"
    />
    <nx-filter-select
      label="Usuario"
      [options]="userOptions()"
      [value]="user() ?? ''"
      (valueChange)="change({ user: $event })"
    />
    <nx-filter-select
      label="Periodo"
      [options]="periodOptions()"
      [value]="period() ?? 'month'"
      (valueChange)="change({ period: $event === 'month' ? '' : $event })"
    />
  `,
})
export class AuditFilters {
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  readonly kindLabel = input.required<string>();
  readonly kinds = input.required<Record<string, string>>();
  readonly periods = input.required<readonly Period[]>();
  readonly kind = input<string>();
  readonly user = input<string>();
  readonly period = input<string>();

  private readonly users = createLoader(() =>
    this.api.get<{ id: string; username: string }[]>('/admin/users'),
  );
  protected readonly kindOptions = computed(() => [
    { value: '', label: this.kindLabel() },
    ...optionsOf(this.kinds()),
  ]);
  protected readonly userOptions = computed(() => [
    { value: '', label: 'Usuario' },
    ...(this.users.value() ?? []).map(({ id, username }) => ({ value: id, label: username })),
  ]);
  protected readonly periodOptions = computed(() =>
    this.periods().map((value) => ({ value, label: periodNames[value] })),
  );

  protected change(changes: Record<string, string>) {
    const queryParams = Object.fromEntries(
      Object.entries(changes).map(([name, value]) => [name, value || null]),
    );
    void this.router.navigate([], {
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
