import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { SessionStore } from '../core/session';
import { poll } from '../deploy/poll';
import { duration } from '../deploy/wording';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { Note } from '../ui/note';
import { DeploymentCard } from './deployment-card';
import { isOlder, type NexusDeployment, type Phase } from './nexus';
import { goAfterDeploying } from './reload';

const FOLLOW_EVERY = 3_000;

@Component({
  imports: [DeploymentCard, Icon, LoadError, Note, Page, RouterLink],
  template: `
    <nx-page heading="Nexus">
      @if (deployment(); as current) {
        <div class="narrow-stack nexus-deployment">
          @if (failed()) {
            <nx-note kind="bad">{{ failureText() }}</nx-note>
          }
          <nx-deployment-card
            [from]="current.from"
            [to]="current.version ?? 'master'"
            [label]="created() ? 'Desplegando' : 'Actualizando'"
            [phases]="phases()"
            [elapsed]="elapsed()"
            [failed]="failed()"
            [done]="done()"
            [returnedTo]="current.returned ? current.from : null"
          >
            @if (failed()) {
              <dl class="data">
                @if (current.from) {
                  <div>
                    <dt>Instalada</dt>
                    <dd>{{ current.from }}</dd>
                  </div>
                }
                @if (current.reason === 'token') {
                  <div>
                    <dt>Motivo</dt>
                    <dd>El token de Cloudflare ha caducado</dd>
                  </div>
                  <div>
                    <dt>Renovar</dt>
                    <dd class="mono">npm run setup:token</dd>
                  </div>
                }
                @if (current.returned) {
                  <div>
                    <dt>Base de datos</dt>
                    <dd>Actualizada</dd>
                  </div>
                }
                @if (created()) {
                  <div>
                    <dt>{{ current.version }}</dt>
                    <dd>Creada, sin desplegar</dd>
                  </div>
                }
              </dl>
            } @else {
              <a class="button ghost main-action" [href]="current.url" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Ver en GitHub
              </a>
            }
          </nx-deployment-card>
          @if (failed()) {
            <div class="actions stacking">
              <a
                class="button primary"
                routerLink="/nexus"
                [queryParams]="{ confirm: true }"
              >
                {{ created() ? 'Desplegar otra vez' : 'Reintentar' }}
              </a>
              <a class="button" [href]="current.url" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Ver en GitHub
              </a>
            </div>
          }
        </div>
      } @else if (unreachable()) {
        <nx-load-error (retry)="read()" />
      } @else {
        <div class="narrow-stack" role="status" aria-label="Cargando">
          <span class="skeleton block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class DeploymentPage {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly leaveFor = inject(goAfterDeploying);

  readonly id = input.required<string>();
  /** The version was made just before, so its creation is the first step. */
  readonly created = input<string>();
  /** It is only being looked at, long after it ended. */
  readonly past = input<string>();

  protected readonly deployment = signal<NexusDeployment | undefined>(undefined);
  protected readonly unreachable = signal(false);
  private readonly now = signal(Date.now());
  protected readonly failed = computed(() =>
    ['failed', 'cancelled'].includes(this.deployment()?.status ?? ''),
  );
  protected readonly done = computed(() => this.deployment()?.status === 'succeeded');
  protected readonly phases = computed<Phase[]>(() => {
    const phases = this.deployment()?.phases ?? [];
    return this.created() ? [{ name: 'create', status: 'succeeded' }, ...phases] : phases;
  });
  protected readonly elapsed = computed(() => {
    const { startedAt = null, finishedAt = null } = this.deployment() ?? {};
    return duration(startedAt, finishedAt, this.now());
  });
  protected readonly failureText = computed(() => {
    const { version, from, returned, status } = this.deployment() ?? {};
    if (returned) return `${version} no responde. Nexus ha vuelto a ${from}`;
    if (status === 'cancelled') return 'Despliegue cancelado';
    return `No se ha ${this.created() ? 'desplegado' : 'actualizado'}`;
  });
  private readonly watch = poll(
    () => this.read(),
    () => (this.deployment()?.status === 'running' ? FOLLOW_EVERY : null),
  );

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 1_000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
    void Promise.resolve().then(() => this.read());
  }

  /** Nexus may miss an answer while it is being replaced, so what was known stays on screen. */
  protected async read() {
    this.unreachable.set(false);
    try {
      const current = await this.api.get<NexusDeployment>(`/admin/nexus/deployments/${this.id()}`);
      this.deployment.set(current);
      if (!this.past() && current.status === 'succeeded')
        void this.leaveFor(this.destination(current));
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else if (!this.deployment()) this.unreachable.set(true);
    }
    this.watch();
  }

  private destination({ version, from }: NexusDeployment) {
    if (!version) return '/nexus';
    const returned = from && isOlder(version, from);
    const done = returned ? 'returned' : this.created() ? 'deployed' : 'updated';
    return `/nexus?${new URLSearchParams({ done, version })}`;
  }
}
