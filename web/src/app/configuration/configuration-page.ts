import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { plural } from '../core/text';
import type { EnvironmentName } from '../projects/project-details';
import { connectPath } from '../servers/link';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { openText } from '../vault/age';
import { SecretOpener } from '../vault/secret-opener';
import { ComparisonView } from './comparison-view';
import {
  type ConfigurationVersion,
  canBeSeen,
  changeDates,
  configurationPath,
  environmentNames,
  isSecret,
  isSet,
  listed,
} from './configuration';
import {
  configurationProblem,
  createConfigurationLoader,
  readVersions,
} from './configuration-data';
import { formatDotenv } from './dotenv';
import { ExportDialog } from './export-dialog';
import { Revealed } from './revealed';
import { VariableForm } from './variable-form';
import { VariableList } from './variable-list';

type View = EnvironmentName | 'compare';
type Opening = { heading: string; use: (identity: string) => Promise<void> };

@Component({
  imports: [
    Badge,
    ComparisonView,
    Dialog,
    ExportDialog,
    Icon,
    LoadError,
    NeedsConnection,
    Note,
    Page,
    RouterLink,
    SecretOpener,
    Segments,
    VariableForm,
    VariableList,
  ],
  template: `
    <nx-page heading="Configuración" [phoneHeading]="phoneHeading()" [back]="data.back()">
      @if (configuration()) {
        <ng-container action>
          <button class="icon-button phone-only" type="button" aria-label="Más" aria-haspopup="dialog" (click)="choosing.set(true)">
            <nx-icon name="more" [size]="22" [weight]="2.5" />
          </button>
          <a nxNeedsConnection class="button wide-only" routerLink="import" [queryParams]="{ environment: environment() }">
            <nx-icon name="upload" [size]="18" />
            Importar
          </a>
          @if (canExport()) {
            <button nxNeedsConnection class="button wide-only" type="button" (click)="exporting.set(true)">
              <nx-icon name="export" [size]="18" />
              Exportar
            </button>
          }
          <a nxNeedsConnection class="button wide-only" routerLink="." [queryParams]="{ variable: '' }" queryParamsHandling="merge">
            <nx-icon name="plus" [size]="18" />
            Añadir
          </a>
          @if (changes()) {
            <a nxNeedsConnection class="button primary wide-only" [routerLink]="[environment(), 'review']">{{ reviewLabel() }}</a>
          }
        </ng-container>
      }
      @if (data.value(); as current) {
        @if (exported(); as name) {
          <nx-note kind="wait" icon="warning">
            {{ name }} descargado sin cifrar
            <button action class="button" type="button" (click)="exported.set(undefined)">Hecho</button>
          </nx-note>
        }
        @if (needsServer()) {
          <nx-note kind="wait" icon="warning">
            Servidor sin conectar
            <a action nxNeedsConnection class="button primary" [routerLink]="connect()" [queryParams]="{ environment: environment() }">Conectar</a>
          </nx-note>
        }
        <div class="configuration-bar">
          @if (views().length > 1) {
            <nx-segments label="Entorno" [options]="views()" [value]="view()" (valueChange)="show($event)" />
          }
          @if (configuration(); as shown) {
            @if (shown.published; as published) {
              <a class="version-link" [routerLink]="[environment(), 'versions']">
                <nx-badge [kind]="isDeployed() ? 'ok' : 'wait'">Versión {{ published.version }} {{ isDeployed() ? 'desplegada' : 'sin desplegar' }}</nx-badge>
                <nx-icon name="chevron" [size]="18" />
              </a>
              @if (shown.server; as server) {
                <a class="version-link server-link" [routerLink]="[environment(), 'server']">
                  <nx-icon name="server" [size]="18" />
                  {{ server.name }}
                  <nx-icon name="chevron" [size]="18" />
                </a>
              }
            } @else {
              <nx-badge class="version-link" kind="off" icon="clock">Sin publicar</nx-badge>
            }
          } @else if (comparison() && canCompareSecrets()) {
            @if (revealed.any()) {
              <button class="button" type="button" (click)="revealed.conceal()">
                <nx-icon name="conceal" [size]="18" />
                Tapar secretos
                <span class="mono countdown">{{ revealed.left() }} s</span>
              </button>
            } @else {
              <button nxNeedsConnection class="button" type="button" (click)="opening.set({ heading: 'Ver secretos', use: revealAll })">
                <nx-icon name="eye" [size]="18" />
                Ver secretos
              </button>
            }
          }
        </div>
        @if (failure(); as problem) {
          <nx-load-error [text]="problemText(problem)" (retry)="data.load()" />
        } @else if (comparison(); as compared) {
          <nx-comparison-view [pre]="compared.pre" [pro]="compared.pro" />
        } @else if (configuration(); as shown) {
          @if (plain().length) {
            <nx-variable-list heading="Configuración" [variables]="plain()" [missing]="shown.missing" [dates]="dates()" />
          }
          @if (secrets().length) {
            <nx-variable-list heading="Secretos" [variables]="secrets()" [missing]="shown.missing" [dates]="dates()" [left]="revealed.left()" [canOpen]="true" (opened)="reveal($event)" (concealed)="revealed.conceal()" />
          }
          @if (!plain().length && !secrets().length) {
            <div class="empty">
              <span class="emblem accent"><nx-icon name="key" [size]="32" /></span>
              <h2>{{ environment().toUpperCase() }} no tiene variables</h2>
              <a nxNeedsConnection class="button primary" routerLink="import" [queryParams]="{ environment: environment() }">
                <nx-icon name="upload" [size]="18" />
                Importar .env
              </a>
              <a nxNeedsConnection class="button" routerLink="." [queryParams]="{ variable: '' }" queryParamsHandling="merge">
                <nx-icon name="plus" [size]="18" />
                Añadir una
              </a>
            </div>
          }
          @if (variable() !== undefined) {
            <nx-variable-form
              [componentId]="id()"
              [environment]="environment()"
              [place]="place()"
              [configuration]="shown"
              [name]="variable() || undefined"
              (saved)="settle()"
              (closed)="edit(null)"
            />
          }
        }
      } @else if (data.failure()) {
        <nx-load-error [text]="problemText(data.failure())" (retry)="data.load()" />
      } @else {
        <div class="column" aria-busy="true">
          <span class="skeleton segments-placeholder"></span>
          <span class="skeleton heading"></span>
          <span class="skeleton half-block"></span>
          <span class="skeleton heading"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
      @if (changes()) {
        <ng-container foot>
          <a nxNeedsConnection class="button primary phone-only" [routerLink]="[environment(), 'review']">{{ reviewLabel() }}</a>
        </ng-container>
      }
    </nx-page>
    @if (choosing()) {
      <nx-dialog label="Acciones" [floating]="true" (closed)="choosing.set(false)">
        <button class="row menu-row" type="button" (click)="choosing.set(false); edit('')">
          <nx-icon name="plus" [size]="20" />
          <span class="lines label-main">Añadir variable</span>
        </button>
        <a class="row menu-row" routerLink="import" [queryParams]="{ environment: environment() }">
          <nx-icon name="upload" [size]="20" />
          <span class="lines label-main">Importar .env</span>
        </a>
        @if (canExport()) {
          <button class="row menu-row" type="button" (click)="choosing.set(false); exporting.set(true)">
            <nx-icon name="export" [size]="20" />
            <span class="lines label-main">Exportar .env</span>
          </button>
        }
      </nx-dialog>
    }
    @if (exporting() && configuration()) {
      <nx-export-dialog [environment]="environment()" [place]="place()" [configuration]="configuration()!" (exported)="export($event)" (closed)="exporting.set(false)" />
    }
    @if (opening(); as opening) {
      <nx-secret-opener [heading]="opening.heading" [componentId]="id()" [use]="opening.use" (closed)="stopOpening()" />
    }
  `,
})
export class ConfigurationPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly id = input.required<string>();
  /** From the address, so that going back works as it does between pages. */
  readonly chosen = input<string>(undefined, { alias: 'environment' });
  readonly variable = input<string>();

  protected readonly data = createConfigurationLoader(this.id);
  protected readonly revealed = new Revealed();
  protected readonly choosing = signal(false);
  protected readonly exporting = signal(false);
  /** The file that has just been downloaded. */
  protected readonly exported = signal<string | undefined>(undefined);
  protected readonly opening = signal<Opening | undefined>(undefined);
  protected readonly problemText = configurationProblem;
  private readonly versions = signal<Partial<Record<EnvironmentName, ConfigurationVersion[]>>>({});

  protected readonly views = computed(() => {
    const environments = this.data.value()?.environments ?? [];
    return [
      ...environments.map((name) => ({ value: name as View, label: name.toUpperCase() })),
      ...(environments.length > 1 ? [{ value: 'compare' as View, label: 'Comparar' }] : []),
    ];
  });
  protected readonly view = computed(
    (): View =>
      this.views().find(({ value }) => value === this.chosen())?.value ??
      this.views()[0]?.value ??
      'pre',
  );
  protected readonly environment = computed((): EnvironmentName => {
    const view = this.view();
    return view === 'compare' ? 'pre' : view;
  });
  protected readonly failure = computed(() => {
    const outcomes = this.data.value()?.outcomes ?? {};
    const names = this.view() === 'compare' ? environmentNames : [this.environment()];
    const failed = names.map((name) => outcomes[name]).find((found) => found && 'failure' in found);
    return failed && 'failure' in failed ? failed.failure : undefined;
  });
  protected readonly configuration = computed(() =>
    this.view() === 'compare' ? undefined : this.valueOf(this.environment()),
  );
  protected readonly connect = computed(() => connectPath(this.id()));
  protected readonly needsServer = computed(() => {
    if (this.view() === 'compare') return false;
    const problem = this.failure();
    if (problem) return problem instanceof ApiProblem && problem.details.reason === 'environment';
    return !!this.configuration() && !this.configuration()?.server;
  });
  protected readonly isDeployed = computed(() => {
    const { server, published } = this.configuration() ?? {};
    return !!published && server?.version === published.version;
  });
  protected readonly place = computed(() => {
    const component = this.data.value()?.component;
    return component ? `${component.name} · ${component.project.name}` : '';
  });
  protected readonly canExport = computed(() => !!this.configuration()?.variables.some(isSet));
  protected readonly canCompareSecrets = computed(() =>
    Object.values(this.comparison() ?? {}).some(({ variables }) => variables.some(canBeSeen)),
  );
  protected readonly comparison = computed(() => {
    const [pre, pro] = [this.valueOf('pre'), this.valueOf('pro')];
    return this.view() === 'compare' && pre && pro ? { pre, pro } : undefined;
  });
  private readonly rows = computed(() => {
    const configuration = this.configuration();
    return configuration ? listed(configuration) : [];
  });
  protected readonly plain = computed(() => this.rows().filter((found) => !isSecret(found)));
  protected readonly secrets = computed(() => this.rows().filter(isSecret));
  protected readonly dates = computed(() => changeDates(this.versions()[this.environment()] ?? []));
  protected readonly changes = computed(
    () => this.configuration()?.variables.filter(({ change }) => change).length ?? 0,
  );
  protected readonly reviewLabel = computed(
    () => `Revisar ${plural(this.changes(), 'cambio', 'cambios')}`,
  );
  protected readonly phoneHeading = computed(() => {
    const name = this.data.value()?.component.name;
    return name ? `${name} · Configuración` : 'Configuración';
  });

  constructor() {
    effect(() => {
      if (this.configuration()?.published) void this.readDates(this.environment());
    });
  }

  protected show(view: View) {
    this.revealed.conceal();
    void this.navigate({ environment: view, variable: null }, true);
  }

  protected edit(name: string | null) {
    void this.navigate({ variable: name }, name === null);
  }

  protected reveal(name: string) {
    const environment = this.environment();
    const use = async (identity: string) => {
      const secrets = await this.openSecrets(identity, environment, name);
      this.revealed.show({ [environment]: secrets });
    };
    this.opening.set({ heading: `Ver ${name}`, use });
  }

  protected readonly revealAll = async (identity: string) => {
    const [pre, pro] = await Promise.all([
      this.openSecrets(identity, 'pre'),
      this.openSecrets(identity, 'pro'),
    ]);
    this.revealed.show({ pre, pro });
  };

  protected stopOpening() {
    this.opening.set(undefined);
  }

  protected export(withSecrets: boolean) {
    this.exporting.set(false);
    const environment = this.environment();
    if (!withSecrets) {
      this.download(environment, new Map());
      return;
    }
    const use = async (identity: string) =>
      this.download(environment, await this.openSecrets(identity, environment));
    this.opening.set({ heading: 'Exportar', use });
  }

  private download(environment: EnvironmentName, secrets: ReadonlyMap<string, string>) {
    const variables = this.valueOf(environment)?.variables ?? [];
    const values = variables.flatMap(({ name, kind, value }) => {
      const found = kind === 'value' ? value : secrets.get(name);
      return found === undefined ? [] : [[name, found] as const];
    });
    const link = document.createElement('a');
    link.download = `${environment}.env`;
    link.href = `data:text/plain;charset=utf-8,${encodeURIComponent(formatDotenv(values))}`;
    link.click();
    this.exported.set(link.download);
  }

  private async openSecrets(identity: string, environment: EnvironmentName, only?: string) {
    const visible = (this.valueOf(environment)?.variables ?? [])
      .filter((variable) => canBeSeen(variable) && (!only || variable.name === only))
      .map(({ name }) => name);
    const path = `${configurationPath(this.id(), environment)}/secrets`;
    const sealed = await this.api.get<Record<string, string>>(path);
    const opened = visible.map(
      async (name) => [name, await openText(sealed[name] ?? '', identity)] as const,
    );
    return new Map(await Promise.all(opened));
  }

  protected async settle() {
    await this.data.load();
    this.edit(null);
  }

  private navigate(queryParams: Record<string, string | null>, replaceUrl: boolean) {
    return this.router.navigate(['/components', this.id(), 'configuration'], {
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }

  private valueOf(name: EnvironmentName) {
    const outcome = this.data.value()?.outcomes[name];
    return outcome && 'value' in outcome ? this.revealed.applyTo(outcome.value, name) : undefined;
  }

  /** The list is complete without them. */
  private async readDates(name: EnvironmentName) {
    try {
      const versions = await readVersions(this.api, this.id(), name);
      this.versions.update((known) => ({ ...known, [name]: versions }));
    } catch {
      return;
    }
  }
}
