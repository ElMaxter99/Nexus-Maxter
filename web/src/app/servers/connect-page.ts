import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { type Configuration, configurationPath } from '../configuration/configuration';
import { configurationLabel, configurationProblem } from '../configuration/configuration-data';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Passkeys } from '../core/passkeys';
import { plural } from '../core/text';
import { poll } from '../deploy/poll';
import type { EnvironmentName, FullComponent } from '../projects/project-details';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { ConnectStart, type Way } from './connect-start';
import { ConnectStep } from './connect-step';
import {
  connectPath,
  endorse,
  failures,
  isOrder,
  keyOf,
  type Link,
  type Preparation,
  shortName,
  stageOf,
} from './link';
import { type Choices, onlyInServer, ServerChanges } from './server-changes';

const EVERY = 2000;
const startHeadings: Record<Way, string> = {
  scan: 'Lanza la orden en el servidor',
  order: 'Pega la orden en el servidor',
  camera: 'Escanea el QR de la terminal',
  code: 'Escribe el código',
};
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof ApiProblem && codes.includes(error.code);

@Component({
  imports: [
    ConnectStart,
    ConnectStep,
    Icon,
    LoadError,
    NeedsConnection,
    Note,
    Page,
    RouterLink,
    ServerChanges,
    SubmitButton,
  ],
  template: `
    <nx-page [heading]="environment() === 'pro' ? 'Conectar servidor de PRO' : 'Conectar servidor'" [back]="back()">
      @if (page.value(); as current) {
        <div class="column connect">
          @if (stage() === 'finished') {
            <nx-note kind="ok">{{ place() }} {{ link()?.report?.restarted ? 'conectado y funcionando' : 'conectado' }}</nx-note>
          }
          <ol class="list connect-steps">
            <li nxConnectStep [number]="1" heading="Configuración" [detail]="published()" [state]="needed().length ? 'current' : 'done'">
              @if (needed().length) {
                <div class="step-body">
                  <nx-note kind="wait" icon="warning">
                    {{ needed().length === 1 ? '1 variable de PRE no está en PRO' : needed().length + ' variables de PRE no están en PRO' }}
                  </nx-note>
                  @for (name of needed(); track name) {
                    <div class="only-server" role="group" [attr.aria-label]="name">
                      <strong class="mono variable-name">{{ name }}</strong>
                      <div class="connect-actions">
                        <a class="button" [routerLink]="configurationPage()" [queryParams]="{ environment: 'pro', variable: name }">Escribir</a>
                        <button class="button" type="button" (click)="skip(name)">No hace falta</button>
                      </div>
                    </div>
                  }
                </div>
              }
            </li>

            <li nxConnectStep [number]="2" [heading]="serverHeading()" [detail]="serverDetail()" [state]="serverState()">
              @if (serverState() !== 'todo' && serverState() !== 'done') {
                <div class="step-body">
                  @if (interruption(); as problem) {
                    <nx-note [kind]="problem.kind">{{ problem.text }}</nx-note>
                    <div class="connect-actions">
                      <button class="button primary" type="button" (click)="restart()">{{ problem.action }}</button>
                    </div>
                  } @else if (stage() === 'start' || stage() === 'order') {
                    <nx-connect-start
                      [componentId]="id()"
                      [environment]="environment()"
                      [repository]="configurationRepository()"
                      [isNew]="!current.configuration?.published"
                      [link]="link()"
                      [secret]="secret()"
                      [(way)]="way"
                      (linked)="follow($event)"
                      (restarted)="forget()"
                    />
                  } @else if (link()?.machine; as machine) {
                    @if (taken(); as other) {
                      <nx-note kind="wait" icon="warning">{{ place() }} ya está en {{ holder() }}</nx-note>
                    }
                    @if (attempt.notice(); as notice) {
                      <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
                    }
                    <dl class="fact-rows connect-facts">
                      <div><dt>Servidor</dt><dd>{{ machine.name }}</dd></div>
                      <div><dt>Usuario</dt><dd>{{ machine.user }}</dd></div>
                      <div><dt>Carpeta</dt><dd class="mono">{{ machine.folder }}</dd></div>
                      <div><dt>Conectar con</dt><dd>{{ current.component.name }} · {{ place() }}</dd></div>
                    </dl>
                    @if (stage() === 'terminal') {
                      <p class="passkey-name mono" aria-label="Passkey">{{ name() }}</p>
                      <div class="waiting-server" role="status">
                        <nx-icon name="spinner" [size]="18" [weight]="2.25" />
                        <strong class="lines">Confírmalo en la terminal</strong>
                      </div>
                    } @else {
                      <div class="connect-actions">
                        @if (!taken()?.isUsed) {
                          <button nxNeedsConnection nxSubmit type="button" busyLabel="Vinculando" [busy]="attempt.busy()" [disabled]="attempt.locked()" (click)="approve()">
                            <nx-icon name="passkey" [size]="18" />
                            {{ taken() ? 'Sustituir servidor' : 'Vincular' }}
                          </button>
                        }
                        <button class="button" type="button" [disabled]="attempt.busy()" (click)="restart()">Cancelar</button>
                      </div>
                    }
                  }
                </div>
              }
            </li>

            <li nxConnectStep [number]="3" heading="Cambios" [detail]="changesDetail()" [state]="changesState()">
              @if (changesState() === 'current' || changesState() === 'busy' || changesState() === 'failed') {
                <div class="step-body">
                  @if (failed(); as problem) {
                    <nx-note kind="bad">{{ problem }}</nx-note>
                    @if (link()?.report?.step === 'apply') {
                      <strong>El .env anterior sigue puesto</strong>
                    }
                    <div class="connect-actions">
                      <button class="button primary" type="button" (click)="restart()">
                        <nx-icon name="retry" [size]="18" />
                        Reintentar
                      </button>
                    </div>
                  } @else if (interruption(); as problem) {
                    <nx-note [kind]="problem.kind">{{ problem.text }}</nx-note>
                    <div class="connect-actions">
                      <button class="button primary" type="button" (click)="restart()">{{ problem.action }}</button>
                    </div>
                  } @else if (stage() === 'unpublished') {
                    <nx-note kind="wait">Falta publicar {{ place() }}</nx-note>
                    <div class="connect-actions">
                      <a class="button primary" [routerLink]="configurationPage()" [queryParams]="{ environment: environment() }">Ver configuración</a>
                    </div>
                  } @else if (stage() === 'changes') {
                    @if (attempt.notice(); as notice) {
                      <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
                    }
                    <nx-server-changes [report]="link()!.report!" [(choices)]="choices" />
                  } @else {
                    <div class="waiting-server" role="status">
                      <nx-icon name="spinner" [size]="18" [weight]="2.25" />
                      <strong class="lines">{{ stage() === 'applying' ? 'Escribiendo variables' : 'Comparando' }}</strong>
                    </div>
                  }
                </div>
              }
            </li>

            <li nxConnectStep [number]="4" [heading]="'Reiniciar ' + place()" [detail]="restartDetail()" [state]="restartState()">
              @if (restartState() === 'busy' || restartState() === 'failed') {
                <div class="step-body">
                  <ul class="connect-changes">
                    <li><nx-icon class="ok-text" name="check" [size]="18" [weight]="2.25" /><span class="lines">.env anterior guardado</span></li>
                    <li><nx-icon class="ok-text" name="check" [size]="18" [weight]="2.25" /><span class="lines">{{ link()?.report?.total }} variables escritas</span></li>
                    @if (restartState() === 'busy') {
                      <li><nx-icon name="spinner" [size]="18" [weight]="2.25" /><strong class="lines" role="status">Arrancando en {{ server() }}</strong></li>
                    }
                  </ul>
                  @if (restartState() === 'failed') {
                    <nx-note kind="bad">{{ place() }} no responde</nx-note>
                    <strong>Vuelve a estar el .env anterior</strong>
                    <div class="connect-actions">
                      <button class="button primary" type="button" (click)="restart()">
                        <nx-icon name="retry" [size]="18" />
                        Reintentar
                      </button>
                      <a class="button" [routerLink]="configurationPage()" [queryParams]="{ environment: environment() }">Editar variables</a>
                    </div>
                  } @else if (interruption(); as problem) {
                    <nx-note [kind]="problem.kind">{{ problem.text }}</nx-note>
                  }
                </div>
              }
            </li>
          </ol>
          @if (stage() === 'changes' && !interruption()) {
            <button nxNeedsConnection nxSubmit class="connect-apply" type="button" busyLabel="Aplicando" [busy]="attempt.busy()" [disabled]="undecided() || attempt.locked()" (click)="apply()">
              Aplicar y reiniciar {{ place() }}
            </button>
          } @else if (stage() === 'finished') {
            <div class="connect-actions">
              <a class="button primary" [routerLink]="configurationPage()" [queryParams]="{ environment: environment() }">Ver configuración</a>
              @if (canConnectPro()) {
                <a class="button" [routerLink]="connectPage()" [queryParams]="{ environment: 'pro' }">Conectar PRO</a>
              }
            </div>
          }
        </div>
      } @else if (page.failure()) {
        <nx-load-error [text]="loadProblem(page.failure())" (retry)="page.load()" />
      } @else {
        <div class="column connect" role="status" aria-label="Cargando">
          <span class="skeleton half-block"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class ConnectPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly passkeys = inject(Passkeys);
  private readonly confirmation = inject(Confirmation);
  private readonly fragment = toSignal(inject(ActivatedRoute).fragment);
  protected readonly attempt = new Attempt();
  readonly id = input.required<string>();
  readonly chosen = input<string>(undefined, { alias: 'environment' });
  readonly linkId = input<string>(undefined, { alias: 'link' });

  protected readonly loadProblem = configurationProblem;
  protected readonly link = signal<Link | undefined>(undefined);
  protected readonly way = signal<Way>('scan');
  protected readonly choices = signal<Choices>({});
  protected readonly name = signal('');
  private readonly preparation = signal<Preparation | undefined>(undefined);
  private readonly isExpired = signal(false);
  private readonly skipped = signal<string[]>([]);
  private readonly now = signal(Date.now());
  private readonly restartedAt = signal<number | undefined>(undefined);

  protected readonly environment = computed(
    (): EnvironmentName => (this.chosen() === 'pro' ? 'pro' : 'pre'),
  );
  protected readonly place = computed(() => this.environment().toUpperCase());
  protected readonly secret = computed(() => this.fragment() ?? null);
  protected readonly stage = computed(() => stageOf(this.link(), !!keyOf(this.secret())));
  protected readonly server = computed(() => this.link()?.machine?.name ?? '');

  protected readonly page = createLoader(async () => {
    const path = configurationPath(this.id(), this.environment());
    const [component, configuration] = await Promise.all([
      this.api.get<FullComponent>(`/components/${this.id()}`),
      this.api.get<Configuration>(path).catch((error) => {
        if (isCode(error, 'repositoryNotReady') && error.details.reason === 'environment') {
          return undefined;
        }
        throw error;
      }),
    ]);
    return { component, configuration };
  });
  protected readonly configurationRepository = computed(() => {
    const repository = this.page.value()?.component.repository ?? '';
    return `${repository.split('/')[0]}/nexus-config`;
  });
  protected readonly back = computed(() => ({
    path: this.configurationPage(),
    label: configurationLabel(this.page.value()?.component),
    query: { environment: this.environment() },
  }));
  protected readonly configurationPage = computed(() => `/components/${this.id()}/configuration`);
  protected readonly connectPage = computed(() => connectPath(this.id()));
  protected readonly published = computed(() => {
    const configuration = this.page.value()?.configuration;
    const version = configuration?.published?.version;
    return version ? `Versión ${version}` : 'Sin publicar';
  });
  protected readonly needed = computed(() =>
    this.link()
      ? []
      : (this.page.value()?.configuration?.missing ?? []).filter(
          (name) => !this.skipped().includes(name),
        ),
  );
  protected readonly taken = computed(() => this.preparation()?.taken);
  protected readonly holder = computed(() => {
    const name = this.page.value()?.configuration?.server?.name;
    return name ? `«${name}»` : 'otro servidor';
  });
  protected readonly undecided = computed(() => {
    const report = this.link()?.report;
    return !!report && onlyInServer(report).some((name) => !this.choices()[name]);
  });
  protected readonly canConnectPro = computed(
    () =>
      this.environment() === 'pre' &&
      !!this.page.value()?.component.environments.some(({ name }) => name === 'pro'),
  );

  protected readonly interruption = computed(() => {
    const isPasted = isOrder(this.secret());
    const action = isPasted ? 'Crear otra orden' : 'Escanear otra vez';
    if (this.isExpired()) {
      const text = isPasted ? 'La orden ha caducado' : 'El QR ha caducado';
      return { kind: 'wait' as const, text, action };
    }
    if (this.link()?.isGone) {
      return { kind: 'bad' as const, text: 'El servidor ya no responde', action };
    }
    return undefined;
  });
  private readonly isLinked = computed(
    () => !['start', 'order', 'question', 'terminal'].includes(this.stage()),
  );
  protected readonly serverState = computed(() => {
    if (this.needed().length) return 'todo';
    if (this.isLinked()) return 'done';
    return this.interruption() ? 'failed' : 'current';
  });
  protected readonly serverHeading = computed(() => {
    const stage = this.stage();
    if (this.serverState() === 'todo' || this.isLinked()) return 'Servidor';
    if (this.interruption()) return 'Conectar servidor';
    if (stage === 'order') return 'Pega la orden en el servidor';
    if (stage === 'start') return startHeadings[this.way()];
    return '¿Es tu servidor?';
  });
  protected readonly serverDetail = computed(() => (this.isLinked() ? this.server() : undefined));

  protected readonly failed = computed(() => {
    const step = this.link()?.report?.step;
    return this.stage() === 'failed' && step !== 'restart'
      ? failures[step ?? 'passkey']
      : undefined;
  });
  protected readonly changesState = computed(() => {
    const stage = this.stage();
    if (!this.isLinked()) return 'todo';
    if (stage === 'restarting' || stage === 'finished') return 'done';
    if (stage === 'failed') return this.failed() ? 'failed' : 'done';
    if (this.interruption()) return 'failed';
    return stage === 'comparing' || stage === 'applying' ? 'busy' : 'current';
  });
  protected readonly changesDetail = computed(() => {
    const report = this.link()?.report;
    const count = report?.differences?.length ?? 0;
    if (this.stage() === 'changes') return `${count} de ${report?.total}`;
    if (this.changesState() !== 'done') return undefined;
    return count ? plural(count, 'aplicado', 'aplicados') : 'Sin cambios';
  });
  protected readonly restartState = computed(() => {
    const stage = this.stage();
    if (stage === 'restarting') return this.isExpired() ? 'failed' : 'busy';
    if (stage === 'finished') return 'done';
    return stage === 'failed' && !this.failed() ? 'failed' : 'todo';
  });
  protected readonly restartDetail = computed(() => {
    const since = this.restartedAt();
    if (this.stage() === 'finished') {
      return this.link()?.report?.restarted ? 'Hecho' : 'No hace falta';
    }
    if (this.stage() !== 'restarting' || !since) return undefined;
    const seconds = Math.max(0, Math.floor((this.now() - since) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });

  private readonly watch = poll(
    () => this.read(),
    () => {
      const stage = this.stage();
      const isOver = ['start', 'unpublished', 'finished', 'failed'].includes(stage);
      return isOver || this.isExpired() ? null : EVERY;
    },
  );

  constructor() {
    effect(() => {
      const id = this.linkId();
      untracked(() => void this.open(id));
    });
    effect((onCleanup) => {
      if (this.stage() !== 'restarting') return;
      untracked(() => this.restartedAt.update((since) => since ?? Date.now()));
      const timer = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(timer));
    });
    effect(() => {
      if (this.stage() === 'question' && !this.preparation()) untracked(() => void this.prepare());
    });
  }

  protected skip(name: string) {
    this.skipped.update((names) => [...names, name]);
  }

  protected follow({ id, key }: { id: string; key: string | null }) {
    return this.go(id, key ?? undefined);
  }

  protected forget() {
    this.way.set('scan');
    if (this.linkId()) void this.go(null);
  }

  /** The terminal has to start again, so there is nothing to keep from this link. */
  protected restart() {
    this.way.set(isOrder(this.secret()) ? 'order' : 'scan');
    void this.go(null);
  }

  protected approve() {
    return this.attempt.run(async () => {
      const id = this.linkId();
      const preparation = this.preparation() ?? (await this.prepare());
      if (!id || !preparation) return;
      const answer = await this.passkeys.sign(preparation.statement);
      const { endorsement, mac } = await endorse(preparation, answer.id, keyOf(this.secret()));
      await this.api.post(`/links/${id}/approval`, {
        componentId: this.id(),
        environment: this.environment(),
        endorsement,
        mac,
        answer,
        replace: !!preparation.taken,
      });
      const used = preparation.signers.find(({ signer }) => signer.id === answer.id);
      if (used) this.name.set(await shortName(used.signer));
      await this.read();
    }, 'GitHub');
  }

  protected apply() {
    const id = this.linkId();
    const { version } = this.link()?.report ?? {};
    const kept = Object.entries(this.choices()).flatMap(([name, choice]) =>
      choice === 'keep' ? [name] : [],
    );
    return this.attempt.run(async () => {
      const send = () => this.api.post(`/links/${id}/application`, { version, kept });
      if ((await this.confirmation.guard(send)) !== cancelled) await this.read();
    });
  }

  private async open(id: string | undefined) {
    this.link.set(undefined);
    this.preparation.set(undefined);
    this.isExpired.set(false);
    this.choices.set({});
    this.restartedAt.set(undefined);
    this.attempt.clear();
    if (!id) return;
    if (isOrder(this.secret())) this.way.set('order');
    await this.read();
    this.watch();
  }

  private async read() {
    const id = this.linkId();
    if (!id) return;
    try {
      const link = await this.api.get<Link>(`/links/${id}`);
      if (id === this.linkId()) this.link.set(link);
    } catch (error) {
      if (isCode(error, 'accessRequestExpired') && id === this.linkId()) this.isExpired.set(true);
    }
  }

  private async prepare() {
    const place = `componentId=${encodeURIComponent(this.id())}&environment=${this.environment()}`;
    try {
      const found = await this.api.get<Preparation>(`/links/${this.linkId()}/approval?${place}`);
      this.preparation.set(found);
      return found;
    } catch (error) {
      void this.attempt.run(() => Promise.reject(error), 'GitHub');
      return undefined;
    }
  }

  private go(link: string | null, fragment?: string) {
    return this.router.navigate([connectPath(this.id())], {
      queryParams: { environment: this.environment(), link },
      ...(fragment && { fragment }),
      replaceUrl: true,
    });
  }
}
