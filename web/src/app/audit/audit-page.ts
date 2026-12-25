import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';

const sections = [
  { path: '/audit', label: 'Correos' },
  { path: '/audit/activity', label: 'Actividad' },
] as const;

@Component({
  selector: 'nx-audit-page',
  imports: [Icon, Page, RouterLink],
  template: `
    <nx-page heading="Auditoría">
      @if (exportable() !== 'never') {
        <ng-container action>
          @if (exportable() === 'yes') {
            <button
              class="icon-button phone-only"
              type="button"
              aria-label="Exportar"
              [disabled]="exporting()"
              [attr.aria-busy]="exporting() || null"
              (click)="export.emit()"
            >
              <nx-icon [name]="exporting() ? 'spinner' : 'export'" [size]="22" />
            </button>
          }
          <button
            class="button wide-only"
            type="button"
            [disabled]="exportable() === 'no' || exporting()"
            [attr.aria-busy]="exporting() || null"
            (click)="export.emit()"
          >
            <nx-icon [name]="exporting() ? 'spinner' : 'export'" [size]="18" />
            {{ exporting() ? 'Exportando' : 'Exportar' }}
          </button>
        </ng-container>
      }
      <div class="audit-bar">
        <nav class="segments" aria-label="Sección">
          @for (section of sections; track section.path) {
            <a
              class="segment"
              [routerLink]="section.path"
              [queryParams]="shared()"
              [attr.aria-current]="section.label === current() ? 'page' : null"
            >
              {{ section.label }}
            </a>
          }
        </nav>
        <ng-content select="[filters]" />
      </div>
      <ng-content />
    </nx-page>
  `,
})
export class AuditPage {
  protected readonly sections = sections;
  readonly current = input.required<(typeof sections)[number]['label']>();
  /** The filters that mean the same in both sections. */
  readonly shared = input.required<Record<string, string | undefined>>();
  readonly exportable = input.required<'yes' | 'no' | 'never'>();
  readonly exporting = input(false);
  readonly export = output<void>();
}
