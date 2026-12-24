import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { displayName, relativeTime } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { roleNames, statusBadges, type UserDetails } from './user-details';

@Component({
  imports: [Badge, Icon, LoadError, Page, RouterLink],
  template: `
    <nx-page heading="Usuarios">
      @if (!users.failure()) {
        <ng-container action>
          <a class="icon-button filled phone-only" routerLink="/users/new" aria-label="Añadir usuario">
            <nx-icon name="plus" [size]="22" />
          </a>
          <a class="button primary wide-only" routerLink="/users/new">
            <nx-icon name="plus" [size]="18" />
            Nuevo usuario
          </a>
        </ng-container>
      }
      @if (users.failure() && !users.value()) {
        <nx-load-error text="No se han podido cargar" (retry)="users.load()" />
      } @else {
        <div class="has-table" [attr.aria-busy]="!users.value()">
          <ul class="list">
            @for (user of users.value(); track user.id) {
              <li>
                <a class="row" [routerLink]="['/users', user.id]">
                  <span class="tile"><nx-icon name="user" [size]="19" /></span>
                  <span class="lines">
                    <span class="label-main">{{ displayName(user.username) }}</span>
                    <span class="label-sub">{{ user.email }}</span>
                  </span>
                  @if (user.role === 'superadmin' && user.status === 'active') {
                    <span class="role">Superadmin</span>
                  } @else {
                    <nx-badge [kind]="badges[user.status].kind">
                      {{ badges[user.status].label }}
                    </nx-badge>
                  }
                </a>
              </li>
            } @empty {
              @for (row of [1, 2, 3]; track row) {
                <li class="row">
                  <span class="skeleton tile"></span>
                  <span class="lines stack tight">
                    <span class="skeleton text"></span>
                    <span class="skeleton text short"></span>
                  </span>
                </li>
              }
            }
          </ul>
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Usuario</th>
                <th scope="col">Correo</th>
                <th scope="col" class="col-role">Rol</th>
                <th scope="col" class="col-access">Último acceso</th>
                <th scope="col" class="col-status">Estado</th>
              </tr>
            </thead>
            <tbody>
              @for (user of users.value(); track user.id) {
                <tr>
                  <th scope="row">
                    <a [routerLink]="['/users', user.id]">{{ displayName(user.username) }}</a>
                  </th>
                  <td>{{ user.email }}</td>
                  <td>{{ roles[user.role] }}</td>
                  <td class="muted">{{ lastAccess(user) }}</td>
                  <td>
                    <nx-badge [kind]="badges[user.status].kind">
                      {{ badges[user.status].label }}
                    </nx-badge>
                  </td>
                </tr>
              } @empty {
                @for (row of [1, 2, 3]; track row) {
                  <tr>
                    @for (cell of [1, 2, 3, 4, 5]; track cell) {
                      <td><span class="skeleton text"></span></td>
                    }
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      }
    </nx-page>
  `,
})
export class Users {
  private readonly api = inject(Api);
  protected readonly badges = statusBadges;
  protected readonly roles = roleNames;
  protected readonly displayName = displayName;
  protected readonly users = createLoader(() => this.api.get<UserDetails[]>('/admin/users'));

  protected lastAccess({ lastAccessAt }: UserDetails) {
    if (!lastAccessAt) return 'Nunca';
    return displayName(relativeTime(lastAccessAt));
  }
}
