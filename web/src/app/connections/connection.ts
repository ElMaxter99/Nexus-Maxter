import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { plural, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { type ConnectionDetails, isProvider, providers } from './providers';

@Component({
  imports: [Badge, Dialog, Field, Icon, LoadError, Note, Page, RouterLink, SubmitButton],
  template: `
    <nx-page [heading]="info().name" [back]="back">
      @if (details.value(); as connection) {
        <div class="columns">
          <div class="card">
            <div class="identity-row">
              <span class="lines label-main">{{ connection.account }}</span>
              @if (connection.lostAccess) {
                <nx-badge kind="bad">Sin acceso</nx-badge>
              } @else {
                <nx-badge kind="ok">Conectado</nx-badge>
              }
            </div>
            @if (connection.lostAccess) {
              <a class="button primary" routerLink="connect">Volver a conectar</a>
            } @else if (count(); as counted) {
              <dl class="facts plain">
                <div>
                  <dt>{{ counted.label }}</dt>
                  <dd>{{ counted.value }}</dd>
                </div>
              </dl>
            }
          </div>
          <div class="column compact">
            @if (connection.accounts?.length) {
              <h2>Cuentas y organizaciones</h2>
              <ul class="list">
                @for (account of connection.accounts; track account.name) {
                  <li class="row">
                    <span class="tile">
                      <nx-icon
                        [name]="account.kind === 'personal' ? 'user' : 'package'"
                        [size]="19"
                      />
                    </span>
                    <span class="lines">
                      <span class="label-main">{{ account.name }}</span>
                      <span class="label-sub">
                        {{ account.kind === 'personal' ? 'Personal' : 'Organización' }}
                      </span>
                    </span>
                    <span class="label-sub">
                      {{ plural(account.repositories, 'repositorio', 'repositorios') }}
                    </span>
                  </li>
                }
              </ul>
            }
            @if (connection.inUse.length) {
              <h2>En uso</h2>
              <ul class="list">
                @for (use of connection.inUse; track $index) {
                  <li class="row">
                    <span class="tile"><nx-icon [name]="info().icon" [size]="19" /></span>
                    <span class="lines">
                      <span class="label-main">{{ use.component }}</span>
                      <span class="label-sub">{{ use.project }}</span>
                    </span>
                  </li>
                }
              </ul>
            }
            @if (connection.provider === 'npm') {
              <form class="stack" (submit)="$event.preventDefault(); changeAccount()">
                @if (attempt.notice(); as notice) {
                  <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
                }
                <nx-field
                  label="Organización o usuario"
                  [(value)]="account"
                  [error]="missing()"
                  [disabled]="attempt.busy()"
                />
                <button
                  nxSubmit
                  busyLabel="Guardando"
                  [busy]="attempt.busy()"
                  [disabled]="!account().trim() || account().trim() === connection.account"
                >
                  Guardar
                </button>
              </form>
            }
            @if (!connection.lostAccess) {
              @if (connection.provider === 'github') {
                <a class="button" [href]="connection.manageUrl">
                  <nx-icon name="plus" [size]="18" />
                  Añadir organización
                </a>
                <a class="button" [href]="connection.manageUrl">
                  <nx-icon name="external" [size]="18" />
                  Cambiar repositorios en GitHub
                </a>
              } @else if (connection.provider === 'vercel') {
                <a class="button" [href]="connection.manageUrl" target="_blank" rel="noopener">
                  <nx-icon name="external" [size]="18" />
                  Cambiar proyectos en Vercel
                </a>
              } @else if (connection.provider === 'render') {
                <a class="button" routerLink="connect">Cambiar clave</a>
              }
            }
            @if (!connection.lostAccess || !connection.inUse.length) {
              <button class="button ghost" type="button" (click)="asking.set(true)">
                Desconectar
              </button>
            }
          </div>
        </div>
      } @else if (details.failure()) {
        <nx-load-error [text]="failureText()" (retry)="details.load()" />
      } @else {
        <div class="columns" aria-busy="true">
          <span class="skeleton identity"></span>
          <div class="column">
            <span class="skeleton heading"></span>
            <span class="skeleton half-block"></span>
            <span class="skeleton control"></span>
          </div>
        </div>
      }
    </nx-page>
    @if (asking()) {
      @if (details.value()?.inUse?.length) {
        <nx-dialog [label]="info().name + ' está en uso'" (closed)="asking.set(false)">
          <h2>{{ info().name }} está en uso</h2>
          <ul class="list">
            @for (use of details.value()?.inUse; track $index) {
              <li class="row">
                <span class="tile"><nx-icon [name]="info().icon" [size]="19" /></span>
                <span class="lines">
                  <span class="label-main">{{ use.component }}</span>
                  <span class="label-sub">{{ use.project }}</span>
                </span>
              </li>
            }
          </ul>
          <button class="button wide" type="button" (click)="asking.set(false)">Cerrar</button>
        </nx-dialog>
      } @else {
        <nx-dialog [label]="'Desconectar ' + info().name" (closed)="asking.set(false)">
          <h2>¿Desconectar {{ info().name }}?</h2>
          @if (provider() !== 'npm') {
            <p class="muted">Nexus borra la clave guardada.</p>
          }
          <div class="actions">
            <button class="button" type="button" [disabled]="leaving()" (click)="asking.set(false)">
              Cancelar
            </button>
            <button
              class="button danger grow"
              type="button"
              [disabled]="leaving()"
              (click)="disconnect()"
            >
              @if (leaving()) {
                <nx-icon name="spinner" [size]="18" />
              }
              Desconectar
            </button>
          </div>
        </nx-dialog>
      }
    }
  `,
})
export class ConnectionPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  readonly provider = input.required<string>();
  protected readonly back = { path: '/settings', label: 'Ajustes' };
  protected readonly plural = plural;
  protected readonly info = computed(() => {
    const provider = this.provider();
    return providers[isProvider(provider) ? provider : 'github'];
  });
  protected readonly asking = signal(false);
  protected readonly leaving = signal(false);
  protected readonly account = signal('');
  protected readonly missing = signal<string | undefined>(undefined);
  protected readonly attempt = new Attempt();

  protected readonly details = createLoader(async () => {
    try {
      const details = await this.api.get<ConnectionDetails>(`/connections/${this.provider()}`);
      this.account.set(details.account);
      return details;
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'notFound') {
        await this.router.navigateByUrl(`/connections/${this.provider()}/connect`, {
          replaceUrl: true,
        });
        return undefined;
      }
      throw error;
    }
  });
  protected readonly failureText = computed(() =>
    problemText(this.details.failure(), this.info().name),
  );
  protected readonly count = computed(() => {
    const { projects, services, libraries } = this.details.value() ?? {};
    if (projects !== undefined) return { label: 'Proyectos', value: projects };
    if (services !== undefined) return { label: 'Servicios', value: services };
    if (libraries !== undefined) return { label: 'Librerías', value: libraries };
    return undefined;
  });

  protected async changeAccount() {
    this.missing.set(undefined);
    let confirmed = true;
    const saved = await this.attempt.run(async () => {
      try {
        const account = this.account().trim();
        const outcome = await this.confirmation.guard(() =>
          this.api.put('/connections/npm', { account }),
        );
        confirmed = outcome !== cancelled;
      } catch (error) {
        if (!(error instanceof ApiProblem && error.code === 'notFound')) throw error;
        this.missing.set('No existe en npm');
      }
    }, 'npm');
    if (!saved || !confirmed || this.missing()) return;
    this.toasts.show('npm guardado');
    await this.details.load();
  }

  protected async disconnect() {
    this.leaving.set(true);
    try {
      const outcome = await this.confirmation.guard(() =>
        this.api.delete(`/connections/${this.provider()}`),
      );
      if (outcome === cancelled) return;
      this.toasts.show(`${this.info().name} desconectado`);
      await this.router.navigateByUrl('/settings');
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'connectionInUse') {
        await this.details.load();
        return;
      }
      this.asking.set(false);
      this.toasts.show(problemText(error, this.info().name), 'bad');
    } finally {
      this.leaving.set(false);
    }
  }
}
