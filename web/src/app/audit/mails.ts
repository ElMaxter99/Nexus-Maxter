import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { plural, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { AuditPage } from './audit-page';
import { download, sheetDate, toCsv } from './csv';
import { AuditFilters, type Period, startOf } from './filters';
import { ListSkeleton } from './list-skeleton';
import { MoreEntries } from './more-entries';
import { NoResults } from './no-results';
import { createPages } from './pages';
import {
  kindIcons,
  kindNames,
  mailBadges,
  reasonNames,
  type SentMail,
  when,
  whoOf,
} from './sent-mail';

type MailPage = {
  entries: SentMail[];
  totals: { sent: number; queued: number; failed: number };
};

const periods: Period[] = ['month', 'today', 'week', 'quarter'];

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
    Note,
    RouterLink,
  ],
  template: `
    <nx-audit-page
      current="Correos"
      [shared]="{ user: user(), period: period() }"
      [exportable]="exportable()"
      [exporting]="exporting()"
      (export)="save()"
    >
      @if (!mails.failure() && !blank()) {
        <nx-audit-filters
          filters
          kindLabel="Tipo"
          [kinds]="kinds"
          [periods]="periods"
          [kind]="kind()"
          [user]="user()"
          [period]="period()"
        />
      }
      @if (mails.failure()) {
        <nx-load-error (retry)="mails.load()" />
      } @else if (mails.value()) {
        @if (blank()) {
          @if (settings.value() === null) {
            <nx-note kind="wait" icon="warning">Correo sin configurar</nx-note>
          }
          <div class="empty">
            <span class="emblem accent"><nx-icon name="mail" [size]="32" /></span>
            <h2>Ningún correo todavía</h2>
            @if (settings.value() === null) {
              <a class="button primary" routerLink="/integrations/mail">Configurar correo</a>
            }
          </div>
        } @else {
          <nav class="segments status-tiles" aria-label="Estado">
            @for (tile of tiles(); track tile.label) {
              <a
                class="segment"
                [routerLink]="[]"
                [queryParams]="{ status: tile.status }"
                queryParamsHandling="merge"
                [replaceUrl]="true"
                [attr.aria-current]="tile.status === chosen() ? 'true' : null"
              >
                <strong [class.alarming]="tile.status === 'failed' && tile.total">{{
                  tile.total
                }}</strong>
                {{ tile.label }}
              </a>
            }
          </nav>
          @if (shown().length) {
            <div class="has-table" [attr.aria-busy]="mails.loading()">
              <ul class="list">
                @for (mail of shown(); track mail.id) {
                  <li>
                    <a class="row" [routerLink]="['/audit/mails', mail.id]" queryParamsHandling="preserve">
                      <span class="tile"><nx-icon [name]="icons[mail.kind]" [size]="19" /></span>
                      <span class="lines">
                        <span class="label-main two-lines">{{ mail.subject }}</span>
                        @if (onlyFailed()) {
                          <span class="label-sub alarming">{{ reasonOf(mail) }}</span>
                        }
                        <span class="label-sub">{{ who(mail) }} · {{ when(mail.createdAt) }}</span>
                      </span>
                      @if (!onlyFailed()) {
                        <nx-badge [kind]="badges[mail.status].kind">
                          {{ badges[mail.status].label }}
                        </nx-badge>
                      }
                    </a>
                  </li>
                }
              </ul>
              <table class="table audit">
                <thead>
                  <tr>
                    <th scope="col">Asunto</th>
                    <th scope="col" class="col-who">Para</th>
                    <th scope="col" [class]="onlyFailed() ? 'col-reason' : 'col-kind'">
                      {{ onlyFailed() ? 'Motivo' : 'Tipo' }}
                    </th>
                    <th scope="col" class="col-date">Fecha</th>
                    <th scope="col" class="col-result">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  @for (mail of shown(); track mail.id) {
                    <tr>
                      <th scope="row">
                        <a [routerLink]="['/audit/mails', mail.id]" queryParamsHandling="preserve">
                          <nx-icon [name]="icons[mail.kind]" [size]="18" />
                          <span>{{ mail.subject }}</span>
                        </a>
                      </th>
                      <td class="who">{{ who(mail) }}</td>
                      @if (onlyFailed()) {
                        <td class="alarming">{{ reasonOf(mail) }}</td>
                      } @else {
                        <td>{{ kinds[mail.kind] }}</td>
                      }
                      <td class="muted">{{ when(mail.createdAt) }}</td>
                      <td>
                        <nx-badge [kind]="badges[mail.status].kind">
                          {{ badges[mail.status].label }}
                        </nx-badge>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <nx-more-entries
              [shown]="shown().length"
              [total]="total()"
              [loading]="mails.loading()"
              (more)="mails.more()"
            />
          } @else {
            <nx-no-results />
          }
        }
      } @else {
        <span class="skeleton tiles-placeholder"></span>
        <nx-list-skeleton />
      }
    </nx-audit-page>
  `,
})
export class AuditMails {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly kinds = kindNames;
  protected readonly icons = kindIcons;
  protected readonly badges = mailBadges;
  protected readonly periods = periods;
  protected readonly who = whoOf;
  protected readonly when = when;

  readonly kind = input<string>();
  readonly user = input<string>();
  readonly period = input<string>();
  readonly status = input<string>();

  protected readonly exporting = signal(false);
  protected readonly chosen = computed(() => {
    const status = this.status();
    return status && status in mailBadges ? status : null;
  });
  protected readonly onlyFailed = computed(() => this.chosen() === 'failed');
  protected readonly mails = createPages<MailPage>(
    '/admin/audit/mails',
    computed(() => ({
      kind: knownKind(this.kind()),
      userId: this.user(),
      status: this.chosen() ?? undefined,
      since: startOf(this.period()).toISOString(),
    })),
  );
  protected readonly settings = createLoader(() => this.api.get<object | null>('/admin/mail'));
  protected readonly shown = computed(() => this.mails.value()?.entries ?? []);
  protected readonly tiles = computed(() => {
    const { sent = 0, queued = 0, failed = 0 } = this.mails.value()?.totals ?? {};
    return [
      { status: null, label: 'Todos', total: sent + queued + failed },
      { status: 'sent', label: 'Enviados', total: sent },
      { status: 'queued', label: 'En cola', total: queued },
      { status: 'failed', label: 'Fallidos', total: failed },
    ];
  });
  protected readonly total = computed(
    () => this.tiles().find(({ status }) => status === this.chosen())?.total ?? 0,
  );
  protected readonly blank = computed(
    () =>
      this.mails.value() !== undefined &&
      !this.mails.loading() &&
      !this.tiles()[0]?.total &&
      !this.kind() &&
      !this.user() &&
      !this.period() &&
      !this.chosen(),
  );
  protected readonly exportable = computed(() => {
    if (this.mails.failure() || this.blank()) return 'never';
    return this.shown().length ? 'yes' : 'no';
  });

  protected reasonOf({ reason }: SentMail) {
    return reason && reasonNames[reason];
  }

  protected async save() {
    this.exporting.set(true);
    try {
      const mails = await this.mails.readAll();
      const rows = mails.map((mail) => [
        sheetDate(mail.createdAt),
        mail.subject,
        mail.user?.username,
        mail.recipient,
        kindNames[mail.kind],
        mailBadges[mail.status].label,
        this.reasonOf(mail),
      ]);
      const header = ['Fecha', 'Asunto', 'Para', 'Correo', 'Tipo', 'Estado', 'Motivo'];
      download('nexus-correos.csv', toCsv([header, ...rows]));
      this.toasts.show(plural(mails.length, 'correo exportado', 'correos exportados'));
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      this.exporting.set(false);
    }
  }
}

const knownKind = (kind: string | undefined) => (kind && kind in kindNames ? kind : undefined);
