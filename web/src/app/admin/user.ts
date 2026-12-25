import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { type Cancelled, Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { displayName, onDay, plural, problemText, relativeDay, relativeTime } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { SubmitButton } from '../ui/submit-button';
import { Toggle } from '../ui/toggle';
import { GeneratePassword } from './generate-password';
import { MailPassword } from './mail-password';
import {
  lastAccessText,
  roleNames,
  statusBadges,
  type UserDetails,
  type UserSession,
} from './user-details';

const factorNames = { app: 'App de autenticación', email: 'Código por correo' } as const;

@Component({
  imports: [
    Badge,
    Dialog,
    GeneratePassword,
    Icon,
    LoadError,
    MailPassword,
    NgTemplateOutlet,
    Page,
    RouterLink,
    SubmitButton,
    Toggle,
  ],
  template: `
    <nx-page [heading]="name() ?? 'Usuario'" [back]="back">
      @if (user(); as user) {
        <nx-badge
          mark
          class="wide-only"
          [kind]="badges[user.status].kind"
          [icon]="badges[user.status].icon"
        >
          {{ badges[user.status].label }}
        </nx-badge>
      }
      @if (user() && !isSelf()) {
        <ng-container action>
          @if (suspended()) {
            <button
              class="button primary wide-only"
              type="button"
              [disabled]="busy()"
              (click)="reactivate()"
            >
              <nx-icon [name]="busy() === 'enable' ? 'spinner' : 'check'" [size]="18" />
              Reactivar
            </button>
          } @else {
            <button
              class="button wide-only"
              type="button"
              [disabled]="busy()"
              (click)="asking.set('suspend')"
            >
              <nx-icon name="pause" [size]="18" />
              Suspender
            </button>
          }
        </ng-container>
      }
      @if (data.value(); as current) {
        @let user = current.user;
        @if (!isSelf() && suspended()) {
          <button
            class="button primary wide phone-only"
            type="button"
            [disabled]="busy()"
            (click)="reactivate()"
          >
            <nx-icon [name]="busy() === 'enable' ? 'spinner' : 'check'" [size]="18" />
            Reactivar
          </button>
        }
        <ng-template #activity>
          <a class="card line-link" routerLink="/audit/activity" [queryParams]="{ user: user.id }">
            <nx-icon name="audit" />
            <span class="lines">Actividad</span>
            <nx-icon name="chevron" [size]="18" />
          </a>
        </ng-template>
        <div class="sheet" [class.suspended]="suspended()">
          <div class="sheet-column">
          <div class="card">
            <div class="identity-row">
              <span class="tile round"><nx-icon name="user" [size]="24" /></span>
              <span class="lines">
                <span class="label-main">{{ user.email ?? name() }}</span>
                <span class="label-sub">{{ roles[user.role] }}</span>
              </span>
              <nx-badge
                class="phone-only"
                [kind]="badges[user.status].kind"
                [icon]="badges[user.status].icon"
              >
                {{ badges[user.status].label }}
              </nx-badge>
            </div>
            <dl class="divided facts halves">
              <div>
                <dt>Último acceso</dt>
                <dd>{{ isSelf() ? 'Ahora' : lastAccess(user) }}</dd>
              </div>
              <div>
                <dt>Programados</dt>
                <dd>{{ scheduled(user) }}</dd>
              </div>
              <div>
                <dt>Alta</dt>
                <dd>{{ displayName(relativeDay(user.createdAt)) }}</dd>
              </div>
              <div>
                <dt>Passkeys</dt>
                <dd>{{ user.passkeys || 'Ninguna' }}</dd>
              </div>
            </dl>
          </div>
          @if (suspended()) {
            <div class="wide-only"><ng-container [ngTemplateOutlet]="activity" /></div>
          }
          </div>
          @if (!suspended()) {
            <section class="card">
              <div>
                <h2>Contraseña</h2>
                <p class="label-sub">{{ passwordAge(user) }}</p>
              </div>
              @if (!isSelf()) {
                <div class="halves">
                  <button
                    class="button"
                    type="button"
                    [disabled]="busy() || !user.email"
                    (click)="asking.set('mail')"
                  >
                    <nx-icon name="mail" [size]="18" />
                    Enviar correo
                  </button>
                  <button
                    class="button"
                    type="button"
                    [disabled]="busy()"
                    (click)="asking.set('generate')"
                  >
                    <nx-icon name="key" [size]="18" />
                    Generar
                  </button>
                </div>
                @if (user.password; as password) {
                  <nx-toggle
                    class="divided toggle-line"
                    label="Cambiar al próximo acceso"
                    [checked]="requiring() ?? password.mustChange"
                    (checkedChange)="requireChange($event)"
                  />
                }
              }
            </section>
          }
          <div class="sheet-column sessions">
          <section class="card sessions">
            <div class="sheet-head">
              <h2>Sesiones</h2>
              @if (current.sessions.length && !isSelf()) {
                <button
                  class="button ghost"
                  type="button"
                  [disabled]="busy()"
                  (click)="asking.set('sessions')"
                >
                  Cerrar todas
                </button>
              }
            </div>
            <ul class="rows">
              @for (session of current.sessions; track session.id) {
                <li class="row">
                  <span class="tile">
                    <nx-icon [name]="isPhone(session) ? 'phone' : 'laptop'" [size]="19" />
                  </span>
                  <span class="lines">
                    <span class="label-main">{{ session.device }}</span>
                    <span class="label-sub">{{ describe(session) }}</span>
                  </span>
                  @if (!isSelf()) {
                    <button
                      class="button ghost"
                      type="button"
                      [attr.aria-label]="'Cerrar ' + session.device + ', ' + describe(session)"
                      [disabled]="busy()"
                      (click)="closeOne(session)"
                    >
                      Cerrar
                    </button>
                  }
                </li>
              } @empty {
                <li class="row muted">Ninguna abierta</li>
              }
            </ul>
          </section>
          @if (!suspended()) {
            <div class="wide-only"><ng-container [ngTemplateOutlet]="activity" /></div>
          }
          </div>
          <section class="card factor">
            <div class="sheet-head">
              <div>
                <h2>Segundo factor</h2>
                <p class="label-sub">
                  {{ user.secondFactor ? factors[user.secondFactor] : 'Ninguno' }}
                </p>
              </div>
              @if (user.secondFactor && user.email && !isSelf()) {
                <button
                  class="button ghost"
                  type="button"
                  aria-label="Quitar segundo factor"
                  [disabled]="busy()"
                  (click)="removeFactor()"
                >
                  @if (busy() === 'reset-second-factor') {
                    <nx-icon name="spinner" [size]="18" />
                  }
                  Quitar
                </button>
              }
            </div>
          </section>
          <div class="phone-only"><ng-container [ngTemplateOutlet]="activity" /></div>
          @if (!isSelf() && !suspended()) {
            <button
              class="button wide phone-only"
              type="button"
              [disabled]="busy()"
              (click)="asking.set('suspend')"
            >
              <nx-icon name="pause" [size]="18" />
              Suspender
            </button>
          }
        </div>
      } @else if (data.failure()) {
        <nx-load-error (retry)="data.load()" />
      } @else {
        <div class="sheet" aria-busy="true">
          <span class="skeleton half-block"></span>
          <span class="skeleton half-block"></span>
          <span class="skeleton block sessions"></span>
        </div>
      }
    </nx-page>
    @if (data.value(); as current) {
      @switch (asking()) {
        @case ('suspend') {
          <nx-dialog label="Suspender" (closed)="dismiss()">
            <h2>¿Suspender a {{ name() }}?</h2>
            @if (current.sessions.length || current.user.schedules) {
              <ul>
                @if (current.sessions.length; as total) {
                  <li class="plain-line">
                    <nx-icon name="signOut" />
                    {{ total === 1 ? 'Se cierra 1 sesión' : 'Se cierran ' + total + ' sesiones' }}
                  </li>
                }
                @if (current.user.schedules; as total) {
                  <li class="plain-line">
                    <nx-icon name="clock" />
                    {{
                      total === 1 ? 'Se pausa 1 programado' : 'Se pausan ' + total + ' programados'
                    }}
                  </li>
                }
              </ul>
            }
            <div class="actions">
              <button class="button" type="button" [disabled]="busy()" (click)="dismiss()">
                Cancelar
              </button>
              <button
                nxSubmit
                class="danger grow"
                type="button"
                busyLabel="Suspendiendo"
                [busy]="busy() === 'disable'"
                (click)="suspend()"
              >
                Suspender
              </button>
            </div>
          </nx-dialog>
        }
        @case ('sessions') {
          <nx-dialog label="Cerrar sesiones" (closed)="dismiss()">
            <h2>
              {{
                current.sessions.length === 1
                  ? '¿Cerrar la sesión de ' + name() + '?'
                  : '¿Cerrar las ' + current.sessions.length + ' sesiones de ' + name() + '?'
              }}
            </h2>
            <div class="actions">
              <button class="button" type="button" [disabled]="busy()" (click)="dismiss()">
                Cancelar
              </button>
              <button
                nxSubmit
                class="grow"
                type="button"
                busyLabel="Cerrando"
                [busy]="busy() === 'sessions'"
                (click)="closeAll()"
              >
                Cerrar sesiones
              </button>
            </div>
          </nx-dialog>
        }
        @case ('mail') {
          <nx-mail-password
            [user]="current.user"
            [sessions]="current.sessions.length"
            (dismissed)="dismiss()"
            (generate)="asking.set('generate')"
            (sent)="mailSent($event)"
          />
        }
        @case ('generate') {
          <nx-generate-password
            [user]="current.user"
            [sessions]="current.sessions.length"
            (dismissed)="dismiss()"
            (generated)="update($event.user, $event.closed)"
          />
        }
      }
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
  protected readonly displayName = displayName;
  protected readonly relativeDay = relativeDay;
  protected readonly lastAccess = lastAccessText;
  protected readonly asking = signal<'suspend' | 'sessions' | 'mail' | 'generate' | undefined>(
    undefined,
  );
  protected readonly busy = signal<string | false>(false);
  protected readonly requiring = signal<boolean | undefined>(undefined);
  private readonly path = computed(() => `/admin/users/${encodeURIComponent(this.id())}`);
  protected readonly data = createLoader(async () => {
    const [user, sessions] = await Promise.all([
      this.api.get<UserDetails>(this.path()),
      this.api.get<UserSession[]>(`${this.path()}/sessions`),
    ]);
    return { user, sessions };
  });
  protected readonly user = computed(() => this.data.value()?.user);
  protected readonly suspended = computed(() => this.user()?.status === 'disabled');
  protected readonly isSelf = computed(() => this.user()?.username === this.username);
  protected readonly name = computed(() => {
    const user = this.user();
    return user && displayName(user.username);
  });

  protected scheduled({ schedules, status }: UserDetails) {
    if (!schedules) return 'Ninguno';
    return status === 'disabled' ? `${schedules} en pausa` : plural(schedules, 'activo', 'activos');
  }

  protected passwordAge({ password }: UserDetails) {
    if (!password) return 'Sin definir';
    const { changedAt, expiresAt } = password;
    if (!expiresAt) return `Cambiada ${onDay(changedAt)}`;
    return new Date(expiresAt) <= new Date()
      ? 'Temporal, caducada'
      : `Temporal, caduca ${onDay(expiresAt)}`;
  }

  protected isPhone({ device }: UserSession) {
    return /iPhone|iPad|Android/.test(device);
  }

  protected describe({ place, lastSeenAt }: UserSession) {
    const when = relativeTime(lastSeenAt);
    return place ? `${place} · ${when}` : displayName(when);
  }

  protected dismiss() {
    if (!this.busy()) this.asking.set(undefined);
  }

  protected suspend() {
    return this.change('disable', true, `Cuenta de ${this.name()} suspendida`);
  }

  protected reactivate() {
    return this.change('enable', false, `Cuenta de ${this.name()} reactivada`);
  }

  protected removeFactor() {
    return this.change('reset-second-factor', true, 'Segundo factor quitado');
  }

  protected closeAll() {
    return this.attempt('sessions', async () => {
      const answer = await this.closeSessions({});
      if (answer === cancelled) return;
      this.keepSessions([]);
      this.toasts.show(plural(answer.closed, 'sesión cerrada', 'sesiones cerradas'));
    });
  }

  protected closeOne({ id, device }: UserSession) {
    return this.attempt(id, async () => {
      if ((await this.closeSessions({ sessionId: id })) === cancelled) return;
      this.keepSessions(this.data.value()?.sessions.filter((session) => session.id !== id) ?? []);
      this.toasts.show(`Sesión de ${device.split(',')[0]} cerrada`);
    });
  }

  protected async requireChange(required: boolean) {
    this.requiring.set(required);
    await this.attempt('change', async () => {
      const user = await this.confirmation.guard(() =>
        this.api.put<UserDetails>(`${this.path()}/password/change-required`, { required }),
      );
      if (user !== cancelled) this.update(user, false);
    });
    this.requiring.set(undefined);
  }

  protected mailSent({ user, closed }: { user: UserDetails; closed: boolean }) {
    this.update(user, closed);
    this.asking.set(undefined);
    this.toasts.show(`Correo enviado a ${this.name()}`);
  }

  protected update(user: UserDetails, closed: boolean) {
    const sessions = closed ? [] : (this.data.value()?.sessions ?? []);
    this.data.set({ user, sessions });
  }

  private change(action: string, closes: boolean, outcome: string) {
    return this.attempt(action, async () => {
      const user = await this.confirmation.guard(() =>
        this.api.post<UserDetails>(`${this.path()}/${action}`),
      );
      if (user === cancelled) return;
      this.update(user, closes);
      this.toasts.show(outcome);
    });
  }

  private closeSessions(which: { sessionId?: string }): Promise<{ closed: number } | Cancelled> {
    return this.confirmation.guard(() =>
      this.api.post<{ closed: number }>(`${this.path()}/sessions/close`, which),
    );
  }

  private keepSessions(sessions: UserSession[]) {
    const current = this.data.value();
    if (current) this.data.set({ ...current, sessions });
  }

  private async attempt(name: string, action: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(name);
    try {
      await action();
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      this.busy.set(false);
      this.asking.set(undefined);
    }
  }
}
