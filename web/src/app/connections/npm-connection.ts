import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { plural, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { groupPage } from '../settings/groups';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import type { NpmAccount, NpmDetails, Use } from './providers';

type Question = { account?: string };

@Component({
  imports: [Badge, Dialog, Icon, LoadError, Page, RouterLink],
  template: `
    <nx-page heading="npm" [back]="back">
      @if (details.value(); as connection) {
        <div class="column compact">
          <div class="card">
            <div class="identity-row">
              <span class="lines label-main">
                {{ plural(connection.npmAccounts.length, 'cuenta', 'cuentas') }}
              </span>
              <nx-badge kind="ok">Conectado</nx-badge>
            </div>
            <dl class="facts text">
              <div>
                <dt>Librerías</dt>
                <dd>{{ connection.libraries }}</dd>
              </div>
            </dl>
          </div>
          <h2>Cuentas y organizaciones</h2>
          <ul class="list">
            @for (account of connection.npmAccounts; track account.name) {
              <li class="row">
                <span class="tile"><nx-icon name="package" [size]="19" /></span>
                <span class="lines">
                  <span class="label-main">{{ account.name }}</span>
                  @if (account.libraries === null) {
                    <span class="label-sub bad-text">Sin respuesta</span>
                  } @else {
                    <span class="label-sub">{{ describe(account) }}</span>
                  }
                </span>
                @if (account.libraries === null) {
                  <button
                    class="button ghost"
                    type="button"
                    [disabled]="retrying()"
                    [attr.aria-label]="'Reintentar ' + account.name"
                    (click)="retry()"
                  >
                    @if (retrying()) {
                      <nx-icon name="spinner" [size]="18" />
                    }
                    Reintentar
                  </button>
                }
                @if (connection.npmAccounts.length > 1) {
                  <span class="row-actions">
                    <button
                      class="icon-button"
                      type="button"
                      [attr.aria-label]="'Quitar ' + account.name"
                      (click)="asking.set({ account: account.name })"
                    >
                      <nx-icon name="close" [size]="18" />
                    </button>
                  </span>
                }
              </li>
            }
          </ul>
          <a class="button" routerLink="/connections/npm/add">
            <nx-icon name="plus" [size]="18" />
            Añadir cuenta
          </a>
          <button class="button ghost" type="button" (click)="asking.set({})">
            Desconectar
          </button>
        </div>
      } @else if (details.failure()) {
        <nx-load-error [text]="failureText()" (retry)="details.load()" />
      } @else {
        <div class="column compact" role="status" aria-label="Cargando" aria-busy="true">
          <span class="skeleton identity"></span>
          <span class="skeleton heading"></span>
          <div class="list">
            @for (row of [1, 2]; track row) {
              <div class="row">
                <span class="skeleton tile"></span>
                <span class="lines">
                  <span class="skeleton text"></span>
                  <span class="skeleton text short"></span>
                </span>
              </div>
            }
          </div>
          <span class="skeleton control"></span>
        </div>
      }
    </nx-page>
    @if (asking(); as question) {
      @let name = question.account ?? 'npm';
      @if (projectsInUse().length) {
        <nx-dialog [label]="name + ' está en uso'" (closed)="asking.set(undefined)">
          <h2>{{ name }} está en uso</h2>
          <ul class="list">
            @for (use of projectsInUse(); track use.project) {
              <li class="row">
                <span class="tile"><nx-icon name="package" [size]="19" /></span>
                <span class="lines">
                  <span class="label-main">{{ use.project }}</span>
                  <span class="label-sub">{{ plural(use.count, 'librería', 'librerías') }}</span>
                </span>
              </li>
            }
          </ul>
          <button class="button wide" type="button" (click)="asking.set(undefined)">Cerrar</button>
        </nx-dialog>
      } @else {
        <nx-dialog [label]="verb() + ' ' + name" (closed)="asking.set(undefined)">
          <h2>¿{{ verb() }} {{ name }}?</h2>
          <div class="actions">
            <button
              class="button"
              type="button"
              [disabled]="removing()"
              (click)="asking.set(undefined)"
            >
              Cancelar
            </button>
            <button
              class="button danger grow"
              type="button"
              [disabled]="removing()"
              (click)="remove(question)"
            >
              @if (removing()) {
                <nx-icon name="spinner" [size]="18" />
              }
              {{ verb() }}
            </button>
          </div>
        </nx-dialog>
      }
    }
  `,
})
export class NpmConnection {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  protected readonly back = groupPage('connections');
  protected readonly plural = plural;
  protected readonly retrying = signal(false);
  protected readonly removing = signal(false);

  protected readonly asking = signal<Question | undefined>(undefined);
  protected readonly verb = computed(() => (this.asking()?.account ? 'Quitar' : 'Desconectar'));

  protected readonly details = createLoader(async () => {
    try {
      return await this.api.get<NpmDetails>('/connections/npm');
    } catch (error) {
      if (!(error instanceof ApiProblem && error.code === 'notFound')) throw error;
      await this.router.navigateByUrl('/connections/npm/connect', { replaceUrl: true });
      return undefined;
    }
  });
  protected readonly failureText = computed(() => problemText(this.details.failure(), 'npm'));

  protected readonly projectsInUse = computed(() => {
    const accounts = this.details.value()?.npmAccounts ?? [];
    const { account } = this.asking() ?? {};
    const asked = accounts.filter(({ name }) => !account || name === account);
    return countByProject(asked.flatMap(({ inUse }) => inUse));
  });

  protected describe({ libraries, inUse }: NpmAccount) {
    const total = plural(libraries ?? 0, 'librería', 'librerías');
    return inUse.length ? `${total} · ${inUse.length} en uso` : total;
  }

  protected async retry() {
    this.retrying.set(true);
    await this.details.load();
    this.retrying.set(false);
  }

  protected async remove({ account }: Question) {
    this.removing.set(true);
    try {
      const outcome = await this.confirmation.guard(() =>
        this.api.delete(
          account ? `/connections/npm/${encodeURIComponent(account)}` : '/connections/npm',
        ),
      );
      if (outcome === cancelled) return;
      if (!account) {
        this.toasts.show('npm desconectado');
        await this.router.navigateByUrl(this.back.path);
        return;
      }
      this.asking.set(undefined);
      this.toasts.show(`${account} quitada`);
      await this.details.load();
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'connectionInUse') {
        await this.details.load();
        return;
      }
      this.asking.set(undefined);
      this.toasts.show(problemText(error, 'npm'), 'bad');
    } finally {
      this.removing.set(false);
    }
  }
}

function countByProject(uses: Use[]) {
  const counts = new Map<string, number>();
  for (const { project } of uses) counts.set(project, (counts.get(project) ?? 0) + 1);
  return [...counts].map(([project, count]) => ({ project, count }));
}
