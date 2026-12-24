import { Component, computed, inject, input, signal } from '@angular/core';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { displayName, problemText, relativeTime } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { roleNames, statusBadges, type UserDetails } from './user-details';

type Action = 'reset-password' | 'reset-second-factor' | 'disable' | 'enable';

const factorNames = { app: 'App', email: 'Correo' } as const;

@Component({
  imports: [Badge, Dialog, Icon, LoadError, Page],
  template: `
    <nx-page [heading]="name() ?? 'Usuario'" [back]="back">
      @if (user.value(); as details) {
        <div class="columns">
          <div class="column">
            <div class="card">
              <div class="identity-row">
                <span class="tile round"><nx-icon name="user" [size]="24" /></span>
                <span class="lines">
                  <span class="label-main">{{ name() }}</span>
                  <span class="label-sub">{{ details.email }}</span>
                </span>
                <nx-badge [kind]="badges[details.status].kind">
                  {{ badges[details.status].label }}
                </nx-badge>
              </div>
            </div>
            <div class="card">
              <dl class="facts">
                <div>
                  <dt>Rol</dt>
                  <dd>{{ roles[details.role] }}</dd>
                </div>
                <div>
                  <dt>Último acceso</dt>
                  <dd>{{ lastAccess(details) }}</dd>
                </div>
                <div class="own-line">
                  <dt>Segundo factor</dt>
                  <dd>{{ details.secondFactor ? factors[details.secondFactor] : 'Ninguno' }}</dd>
                </div>
              </dl>
            </div>
          </div>
          @if (!isSelf()) {
            <div class="column compact">
              @if (details.status === 'disabled') {
                <button
                  class="button primary"
                  type="button"
                  [disabled]="busy()"
                  (click)="run('enable')"
                >
                  Activar
                </button>
              } @else {
                <button
                  class="button"
                  type="button"
                  [disabled]="busy()"
                  (click)="run('reset-password')"
                >
                  <nx-icon [name]="busy() === 'reset-password' ? 'spinner' : 'key'" [size]="18" />
                  Restablecer contraseña
                </button>
                @if (details.secondFactor) {
                  <button
                    class="button"
                    type="button"
                    [disabled]="busy()"
                    (click)="run('reset-second-factor')"
                  >
                    <nx-icon
                      [name]="busy() === 'reset-second-factor' ? 'spinner' : 'shield'"
                      [size]="18"
                    />
                    Quitar segundo factor
                  </button>
                }
                <button
                  class="button ghost"
                  type="button"
                  [disabled]="busy()"
                  (click)="asking.set(true)"
                >
                  Desactivar
                </button>
              }
            </div>
          }
        </div>
      } @else if (user.failure()) {
        <nx-load-error (retry)="user.load()" />
      } @else {
        <div class="columns" aria-busy="true">
          <div class="column">
            <span class="skeleton identity"></span>
            <span class="skeleton half-block"></span>
          </div>
          <div class="column">
            <span class="skeleton control"></span>
            <span class="skeleton control"></span>
          </div>
        </div>
      }
    </nx-page>
    @if (asking()) {
      <nx-dialog label="Desactivar usuario" (closed)="asking.set(false)">
        <h2>¿Desactivar a {{ name() }}?</h2>
        <p class="muted">Se cierran sus sesiones y se paran sus despliegues programados.</p>
        <div class="actions">
          <button class="button" type="button" (click)="asking.set(false)">Cancelar</button>
          <button class="button danger grow" type="button" (click)="run('disable')">
            Desactivar
          </button>
        </div>
      </nx-dialog>
    }
  `,
})
export class UserPage {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  private readonly username = inject(SessionStore).current()?.user.username;

  readonly id = input.required<string>();
  protected readonly back = { path: '/users', label: 'Usuarios' };
  protected readonly badges = statusBadges;
  protected readonly roles = roleNames;
  protected readonly factors = factorNames;
  protected readonly asking = signal(false);
  protected readonly busy = signal<Action | false>(false);
  protected readonly user = createLoader(() =>
    this.api.get<UserDetails>(`/admin/users/${encodeURIComponent(this.id())}`),
  );
  protected readonly name = computed(() => {
    const user = this.user.value();
    return user && displayName(user.username);
  });
  protected readonly isSelf = computed(() => this.user.value()?.username === this.username);

  protected lastAccess({ lastAccessAt }: UserDetails) {
    return lastAccessAt ? displayName(relativeTime(lastAccessAt)) : 'Nunca';
  }

  protected async run(action: Action) {
    this.asking.set(false);
    this.busy.set(action);
    try {
      const updated = await this.confirmation.guard(() =>
        this.api.post<UserDetails>(`/admin/users/${this.id()}/${action}`),
      );
      if (updated === cancelled) return;
      this.user.set(updated);
      this.toasts.show(this.outcome(action));
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      this.busy.set(false);
    }
  }

  private outcome(action: Action) {
    return {
      'reset-password': `Invitación enviada a ${this.name()}`,
      'reset-second-factor': 'Segundo factor quitado',
      disable: `${this.name()} desactivado`,
      enable: `${this.name()} activado`,
    }[action];
  }
}
