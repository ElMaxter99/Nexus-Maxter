import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { displayName, plural, relativeTime } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { BOT_API, backToBot, type PersonSummary } from './bot';
import { Initials } from './initials';

type Filter = 'all' | 'connected' | 'muted' | 'blocked';
type ListedPerson = PersonSummary & { connected: boolean };
type People = { people: ListedPerson[]; total: number; totals: Record<Filter, number> };

const PAGE_SIZE = 20;
const TYPING_PAUSE = 250;

const filters: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'connected', label: 'Conectadas' },
  { value: 'muted', label: 'Silenciadas' },
  { value: 'blocked', label: 'Bloqueadas' },
];

@Component({
  imports: [Badge, Icon, Initials, LoadError, Page, RouterLink],
  template: `
    <nx-page heading="Personas" [back]="back">
      <div class="bot-page">
        @if (people.value(); as current) {
          @if (!current.totals.all) {
            <div class="card empty" role="status">
              <span class="tile round"><nx-icon name="user" [size]="24" /></span>
              <h2>Nadie ha escrito al bot</h2>
            </div>
          } @else {
            <div class="user-filters">
              <label class="search">
                <span class="visually-hidden">Buscar persona</span>
                <nx-icon name="search" [size]="18" />
                <input
                  #box
                  class="input"
                  type="search"
                  placeholder="Buscar"
                  autocomplete="off"
                  maxlength="100"
                  [value]="search()"
                  (input)="find(box.value)"
                />
              </label>
              <div class="pills" role="group" aria-label="Estado">
                @for (option of filters; track option.value) {
                  <button
                    class="status-pill"
                    type="button"
                    [attr.aria-pressed]="filter() === option.value"
                    [disabled]="!current.totals[option.value] && filter() !== option.value"
                    (click)="choose(option.value)"
                  >
                    {{ option.label }}
                  </button>
                }
              </div>
            </div>
            @if (current.people.length) {
              <ul class="list">
                @for (person of current.people; track person.id) {
                  <li>
                    <a class="row" [routerLink]="person.id">
                      <nx-initials [name]="person.name" />
                      <span class="lines">
                        <span class="label-main">{{ person.name }}</span>
                        <span class="label-sub">
                          <span class="wide-inline">{{ handle(person) }} · </span>{{ activity(person) }}
                        </span>
                      </span>
                      @if (person.status === 'blocked') {
                        <nx-badge kind="bad">Bloqueada</nx-badge>
                      } @else if (person.status === 'muted') {
                        <nx-badge kind="wait">Silenciada</nx-badge>
                      } @else if (person.warnings) {
                        <nx-badge kind="off" icon="minus">
                          Aviso {{ person.warnings }} de {{ person.maxWarnings }}
                        </nx-badge>
                      } @else if (person.connected) {
                        <nx-badge kind="ok">Conectada</nx-badge>
                      }
                      <nx-icon class="chevron" name="chevron" [size]="18" />
                    </a>
                  </li>
                }
              </ul>
              @if (more(); as count) {
                <button class="button" type="button" (click)="showMore()">Ver {{ count }} más</button>
              }
            } @else {
              <div class="card empty" role="status">
                <span class="tile round"><nx-icon name="search" [size]="24" /></span>
                <h2>Nadie coincide{{ search().trim() ? ' con «' + search().trim() + '»' : '' }}</h2>
                @if (search()) {
                  <button class="button" type="button" (click)="find(''); box.focus()">
                    Borrar búsqueda
                  </button>
                }
              </div>
            }
          }
        } @else if (people.failure()) {
          <nx-load-error text="No se han podido cargar las personas" (retry)="people.load()" />
        } @else {
          <span class="skeleton control" aria-busy="true"></span>
          <ul class="list" aria-busy="true">
            @for (row of [1, 2, 3, 4, 5]; track row) {
              <li class="row">
                <span class="skeleton initials"></span>
                <span class="lines stack tight">
                  <span class="skeleton text short"></span>
                  <span class="skeleton text"></span>
                </span>
              </li>
            }
          </ul>
        }
      </div>
    </nx-page>
  `,
})
export class PeoplePage {
  private readonly api = inject(Api);
  private typing?: ReturnType<typeof setTimeout>;
  protected readonly back = backToBot;
  protected readonly filters = filters;
  protected readonly search = signal('');
  protected readonly filter = signal<Filter>('all');
  private readonly limit = signal(PAGE_SIZE);
  private readonly path = computed(() => {
    const query = new URLSearchParams({ limit: String(this.limit()) });
    if (this.search().trim()) query.set('search', this.search().trim());
    if (this.filter() !== 'all') query.set('status', this.filter());
    return `${BOT_API}/people?${query}`;
  });
  protected readonly people = createLoader(() => this.read());
  protected readonly more = computed(() => {
    const { people = [], total = 0 } = this.people.value() ?? {};
    return Math.min(total - people.length, PAGE_SIZE);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.typing));
  }

  protected find(text: string) {
    this.search.set(text);
    this.limit.set(PAGE_SIZE);
    clearTimeout(this.typing);
    this.typing = setTimeout(() => this.people.load(), TYPING_PAUSE);
  }

  protected choose(filter: Filter) {
    this.filter.set(filter);
    this.limit.set(PAGE_SIZE);
    void this.people.load();
  }

  protected showMore() {
    this.limit.update((limit) => limit + PAGE_SIZE);
    void this.people.load();
  }

  protected handle({ username }: PersonSummary) {
    return username ? `@${username}` : 'Sin usuario';
  }

  protected activity({ messagesToday, lastMessageAt }: PersonSummary) {
    return messagesToday
      ? `${plural(messagesToday, 'mensaje', 'mensajes')} hoy`
      : displayName(relativeTime(lastMessageAt));
  }

  /** Asks again when the filters have changed while waiting. */
  private async read(): Promise<People> {
    const path = this.path();
    const people = await this.api.get<People>(path);
    return path === this.path() ? people : this.read();
  }
}
