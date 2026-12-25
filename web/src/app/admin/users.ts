import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { SessionStore } from '../core/session';
import { displayName, plural } from '../core/text';
import { watchPhone } from '../core/viewport';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { type BulkActionName, bulkActions } from './bulk-actions';
import { BulkDialog } from './bulk-dialog';
import { lastAccessText, roleNames, statusBadges, type UserSummary } from './user-details';

type StatusFilter = 'all' | UserSummary['status'];

const filterNames = [
  { value: 'all', label: 'Todos' },
  { value: 'active', label: 'Activos' },
  { value: 'invited', label: 'Invitados' },
  { value: 'disabled', label: 'Suspendidos' },
] as const;

const bulkButtons = [
  { name: 'mail', label: 'Enviar correo', icon: 'mail' },
  { name: 'closeSessions', label: 'Cerrar sesiones', icon: 'signOut' },
  { name: 'suspend', label: 'Suspender', icon: 'pause' },
] as const;

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

@Component({
  imports: [Badge, BulkDialog, Icon, LoadError, Page, RouterLink],
  template: `
    <nx-page [heading]="heading()">
      @if (!users.failure()) {
        <ng-container action>
          @if (selecting()) {
            <button class="button ghost phone-only" type="button" (click)="clearSelection()">
              Cancelar
            </button>
          } @else {
            @if (selectable().length) {
              <button class="button ghost phone-only" type="button" (click)="choosing.set(true)">
                Seleccionar
              </button>
            }
            <a class="icon-button filled phone-only" routerLink="/users/new" aria-label="Nuevo usuario">
              <nx-icon name="plus" [size]="22" />
            </a>
          }
          <a class="button primary wide-only" routerLink="/users/new">
            <nx-icon name="plus" [size]="18" />
            Nuevo usuario
          </a>
        </ng-container>
      }
      <p class="visually-hidden" role="status">{{ selecting() ? selectedText() : '' }}</p>
      @if (users.failure() && !users.value()) {
        <nx-load-error text="No se han podido cargar" (retry)="users.load()" />
      } @else {
        <div class="user-filters" [class.selecting]="selecting()">
          <label class="search">
            <span class="visually-hidden">Buscar usuarios</span>
            <nx-icon name="search" [size]="18" />
            <input
              #box
              class="input"
              type="search"
              placeholder="Buscar"
              autocomplete="off"
              [value]="search()"
              (input)="search.set(box.value)"
            />
          </label>
          <div class="pills" role="group" aria-label="Estado">
            @for (option of filters(); track option.value) {
              <button
                class="status-pill"
                type="button"
                [attr.aria-pressed]="filter() === option.value"
                [disabled]="option.total === 0 && filter() !== option.value"
                (click)="filter.set(option.value)"
              >
                {{ option.label }}
                <span class="mono">{{ option.total ?? '–' }}</span>
              </button>
            }
          </div>
        </div>
        @if (selecting()) {
          <div class="selection" role="group" aria-label="Acciones">
            <strong>{{ selectedText() }}</strong>
            @for (button of bulkButtons; track button.name) {
              <button
                class="button"
                type="button"
                [disabled]="!suited()[button.name].length"
                (click)="asking.set(button.name)"
              >
                <nx-icon [name]="button.icon" [size]="18" />
                {{ button.label }}
              </button>
            }
            <button class="button ghost" type="button" (click)="clearSelection()">Cancelar</button>
          </div>
        }
        @if (users.value() && !shown().length) {
          <div class="card empty nobody" role="status">
            <span class="tile round"><nx-icon name="search" [size]="24" /></span>
            <h2>Nadie con «{{ search().trim() }}»</h2>
            <button class="button" type="button" (click)="clearSearch(box)">Borrar búsqueda</button>
          </div>
        } @else {
          <div class="has-table" [attr.aria-busy]="!users.value()">
            <ul class="list">
              @for (user of shown(); track user.id) {
                <li class="row">
                  @if (selecting() && !isSelf(user)) {
                    <label class="checkbox-target">
                      <input
                        class="checkbox"
                        type="checkbox"
                        [attr.aria-label]="'Seleccionar a ' + displayName(user.username)"
                        [checked]="chosen().has(user.id)"
                        (change)="toggle(user)"
                      />
                    </label>
                  } @else {
                    <span class="tile"><nx-icon name="user" [size]="19" /></span>
                  }
                  <a class="person" [routerLink]="['/users', user.id]">
                    <span class="lines">
                      <span class="label-main">{{ displayName(user.username) }}</span>
                      @if (user.mustChangePassword) {
                        <span class="label-sub pending">Cambio pendiente</span>
                      } @else {
                        <span class="label-sub">{{ user.email }}</span>
                      }
                    </span>
                    <nx-badge [kind]="badges[user.status].kind" [icon]="badges[user.status].icon">
                      {{ badges[user.status].label }}
                    </nx-badge>
                  </a>
                </li>
              } @empty {
                @for (row of [1, 2, 3, 4, 5, 6]; track row) {
                  <li class="row">
                    <span class="skeleton tile"></span>
                    <span class="lines stack tight">
                      <span class="skeleton text"></span>
                      <span class="skeleton text short"></span>
                    </span>
                    <span class="skeleton pill"></span>
                  </li>
                }
              }
            </ul>
            <table class="table users">
              <thead>
                <tr>
                  <td class="col-select">
                    <label class="checkbox-target">
                      <input
                        class="checkbox"
                        type="checkbox"
                        aria-label="Seleccionar todos"
                        [disabled]="!selectable().length"
                        [checked]="allChosen()"
                        [indeterminate]="chosen().size > 0 && !allChosen()"
                        (change)="toggleAll()"
                      />
                    </label>
                  </td>
                  <th scope="col">Usuario</th>
                  <th scope="col" class="col-role">Rol</th>
                  <th scope="col" class="col-access">Último acceso</th>
                  <th scope="col" class="col-sessions">Sesiones</th>
                  <th scope="col" class="col-status">Estado</th>
                </tr>
              </thead>
              <tbody>
                @for (user of shown(); track user.id) {
                  <tr [class.selected]="chosen().has(user.id)">
                    <td class="col-select">
                      @if (!isSelf(user)) {
                        <label class="checkbox-target">
                          <input
                            class="checkbox"
                            type="checkbox"
                            [attr.aria-label]="'Seleccionar a ' + displayName(user.username)"
                            [checked]="chosen().has(user.id)"
                            (change)="toggle(user)"
                          />
                        </label>
                      }
                    </td>
                    <th scope="row">
                      <a [routerLink]="['/users', user.id]">{{ displayName(user.username) }}</a>
                      @if (user.mustChangePassword) {
                        <span class="label-sub pending">Cambio de contraseña pendiente</span>
                      } @else {
                        <span class="label-sub">{{ user.email }}</span>
                      }
                    </th>
                    <td class="col-role">{{ roles[user.role] }}</td>
                    <td class="col-access muted">{{ isSelf(user) ? 'Ahora' : lastAccess(user) }}</td>
                    <td class="col-sessions mono">{{ user.sessions }}</td>
                    <td class="col-status">
                      <nx-badge [kind]="badges[user.status].kind" [icon]="badges[user.status].icon">
                        {{ badges[user.status].label }}
                      </nx-badge>
                    </td>
                  </tr>
                } @empty {
                  @for (row of [1, 2, 3, 4, 5, 6]; track row) {
                    <tr>
                      <td class="col-select"></td>
                      @for (column of columns; track column) {
                        <td [class]="column"><span class="skeleton text"></span></td>
                      }
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
        }
      }
      @if (selecting()) {
        <div foot class="bulk phone-only" role="group" aria-label="Acciones">
          @for (button of bulkButtons; track button.name) {
            <button
              class="button"
              type="button"
              [disabled]="!suited()[button.name].length"
              (click)="asking.set(button.name)"
            >
              <nx-icon [name]="button.icon" />
              {{ button.label }}
            </button>
          }
        </div>
      }
    </nx-page>
    @if (asking(); as name) {
      <nx-bulk-dialog
        [action]="actions[name]"
        [users]="suited()[name]"
        (dismissed)="asking.set(undefined)"
        (finished)="finish()"
      />
    }
  `,
})
export class Users {
  private readonly api = inject(Api);
  private readonly username = inject(SessionStore).current()?.user.username;
  private readonly isPhone = watchPhone();
  protected readonly badges = statusBadges;
  protected readonly roles = roleNames;
  protected readonly actions = bulkActions;
  protected readonly bulkButtons = bulkButtons;
  protected readonly columns = ['col-name', 'col-role', 'col-access', 'col-sessions', 'col-status'];
  protected readonly displayName = displayName;
  protected readonly lastAccess = lastAccessText;

  protected readonly users = createLoader(() => this.api.get<UserSummary[]>('/admin/users'));
  protected readonly search = signal('');
  protected readonly filter = signal<StatusFilter>('all');
  protected readonly choosing = signal(false);
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());
  protected readonly asking = signal<BulkActionName | undefined>(undefined);

  private readonly found = computed(() => {
    const wanted = plain(this.search().trim());
    return this.users
      .value()
      ?.filter(({ username, email }) => plain(`${username} ${email ?? ''}`).includes(wanted));
  });
  protected readonly filters = computed(() =>
    filterNames.map((option) => ({
      ...option,
      total: this.found()?.filter((user) => matches(user, option.value)).length,
    })),
  );
  protected readonly shown = computed(() =>
    (this.found() ?? []).filter((user) => matches(user, this.filter())),
  );
  protected readonly selectable = computed(() => this.shown().filter((user) => !this.isSelf(user)));
  protected readonly allChosen = computed(
    () =>
      this.selectable().length > 0 && this.selectable().every(({ id }) => this.chosen().has(id)),
  );
  protected readonly selecting = computed(
    () => this.chosen().size > 0 || (this.choosing() && this.isPhone()),
  );
  protected readonly selectedText = computed(() =>
    plural(this.chosen().size, 'seleccionado', 'seleccionados'),
  );
  protected readonly heading = computed(() =>
    this.selecting() && this.isPhone() ? this.selectedText() : 'Usuarios',
  );
  protected readonly suited = computed(() => {
    const chosen = (this.users.value() ?? []).filter(({ id }) => this.chosen().has(id));
    return {
      mail: chosen.filter(bulkActions.mail.suits),
      closeSessions: chosen.filter(bulkActions.closeSessions.suits),
      suspend: chosen.filter(bulkActions.suspend.suits),
    };
  });

  protected isSelf({ username }: UserSummary) {
    return username === this.username;
  }

  protected toggle({ id }: UserSummary) {
    const chosen = new Set(this.chosen());
    if (!chosen.delete(id)) chosen.add(id);
    this.chosen.set(chosen);
    if (this.isPhone()) this.choosing.set(true);
  }

  protected toggleAll() {
    this.chosen.set(new Set(this.allChosen() ? [] : this.selectable().map(({ id }) => id)));
  }

  protected clearSelection() {
    this.choosing.set(false);
    this.chosen.set(new Set());
  }

  protected clearSearch(box: HTMLInputElement) {
    this.search.set('');
    box.focus();
  }

  protected finish() {
    this.asking.set(undefined);
    this.clearSelection();
    void this.users.load();
  }
}

function matches({ status }: UserSummary, filter: StatusFilter) {
  return filter === 'all' || status === filter;
}
