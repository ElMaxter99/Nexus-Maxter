import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { plural, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { AuditPage } from './audit-page';
import { download, sheetDate, toCsv } from './csv';
import { AuditFilters, type Period, startOf } from './filters';
import { ListSkeleton } from './list-skeleton';
import { MoreEntries } from './more-entries';
import { NoResults } from './no-results';
import { createPages } from './pages';
import { areaNames, iconOf, type RecordedAction, resultBadges } from './recorded-action';
import { when } from './sent-mail';

type ActivityPage = { entries: RecordedAction[]; total: number };

const periods: Period[] = ['month', 'today', 'week', 'quarter', 'year'];

@Component({
  imports: [
    AuditFilters,
    AuditPage,
    Badge,
    Icon,
    ListSkeleton,
    LoadError,
    MoreEntries,
    NoResults,
    RouterLink,
  ],
  template: `
    <nx-audit-page
      current="Actividad"
      [shared]="{ user: user(), period: period() }"
      [exportable]="activity.failure() ? 'never' : shown().length ? 'yes' : 'no'"
      [exporting]="exporting()"
      (export)="save()"
    >
      @if (!activity.failure()) {
        <nx-audit-filters
          filters
          kindLabel="Área"
          [kinds]="areas"
          [periods]="periods"
          [kind]="kind()"
          [user]="user()"
          [period]="period()"
        />
      }
      @if (activity.failure()) {
        <nx-load-error (retry)="activity.load()" />
      } @else if (activity.value(); as page) {
        @if (shown().length) {
          <div class="has-table" [attr.aria-busy]="activity.loading()">
            <ul class="list">
              @for (entry of shown(); track entry.id) {
                <li>
                  <a class="row" [routerLink]="[entry.id]" queryParamsHandling="preserve">
                    <span class="tile"><nx-icon [name]="iconOf(entry.action)" [size]="19" /></span>
                    <span class="lines">
                      <span class="label-main">{{ entry.summary }}</span>
                      <span class="label-sub">
                        {{ entry.user?.username }} · {{ when(entry.createdAt) }}
                      </span>
                    </span>
                    @if (entry.status === 'failed') {
                      <nx-badge kind="bad">Fallido</nx-badge>
                    }
                  </a>
                </li>
              }
            </ul>
            <table class="table audit">
              <thead>
                <tr>
                  <th scope="col">Acción</th>
                  <th scope="col" class="col-who">Quién</th>
                  <th scope="col" class="col-area">Área</th>
                  <th scope="col" class="col-device">Dispositivo</th>
                  <th scope="col" class="col-date">Fecha</th>
                  <th scope="col" class="col-result">Resultado</th>
                </tr>
              </thead>
              <tbody>
                @for (entry of shown(); track entry.id) {
                  <tr>
                    <th scope="row">
                      <a [routerLink]="[entry.id]" queryParamsHandling="preserve">
                        <nx-icon [name]="iconOf(entry.action)" [size]="18" />
                        <span>{{ entry.summary }}</span>
                      </a>
                    </th>
                    <td class="who">{{ entry.user?.username }}</td>
                    <td>{{ areas[entry.area] }}</td>
                    <td class="col-device muted">{{ entry.device }}</td>
                    <td class="muted">{{ when(entry.createdAt) }}</td>
                    <td>
                      <nx-badge [kind]="badges[entry.status].kind">
                        {{ badges[entry.status].label }}
                      </nx-badge>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <nx-more-entries
            [shown]="shown().length"
            [total]="page.total"
            [loading]="activity.loading()"
            (more)="activity.more()"
          />
        } @else {
          <nx-no-results />
        }
      } @else {
        <nx-list-skeleton />
      }
    </nx-audit-page>
  `,
})
export class AuditActivity {
  private readonly toasts = inject(Toasts);
  protected readonly areas = areaNames;
  protected readonly badges = resultBadges;
  protected readonly periods = periods;
  protected readonly iconOf = iconOf;
  protected readonly when = when;

  readonly kind = input<string>();
  readonly user = input<string>();
  readonly period = input<string>();

  protected readonly exporting = signal(false);
  protected readonly activity = createPages<ActivityPage>(
    '/admin/audit/activity',
    computed(() => ({
      area: knownArea(this.kind()),
      userId: this.user(),
      since: startOf(this.period()).toISOString(),
    })),
  );
  protected readonly shown = computed(() => this.activity.value()?.entries ?? []);

  protected async save() {
    this.exporting.set(true);
    try {
      const entries = await this.activity.readAll();
      const rows = entries.map((entry) => [
        sheetDate(entry.createdAt),
        entry.summary,
        entry.user?.username,
        areaNames[entry.area],
        entry.device,
        entry.place,
        resultBadges[entry.status].label,
      ]);
      const header = ['Fecha', 'Acción', 'Quién', 'Área', 'Dispositivo', 'Lugar', 'Resultado'];
      download('nexus-actividad.csv', toCsv([header, ...rows]));
      this.toasts.show(plural(entries.length, 'acción exportada', 'acciones exportadas'));
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      this.exporting.set(false);
    }
  }
}

const knownArea = (area: string | undefined) => (area && area in areaNames ? area : undefined);
