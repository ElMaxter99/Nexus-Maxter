import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { plural } from '../core/text';
import type { EnvironmentName } from '../projects/project-details';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { NeedsConnection } from '../ui/needs-connection';
import { Segments } from '../ui/segments';
import { ComparisonView } from './comparison-view';
import {
  type ConfigurationVersion,
  changeDates,
  environmentNames,
  isSecret,
  listed,
} from './configuration';
import {
  configurationProblem,
  createConfigurationLoader,
  readVersions,
} from './configuration-data';
import { VariableForm } from './variable-form';
import { VariableList } from './variable-list';

type View = EnvironmentName | 'compare';

@Component({
  imports: [
    Badge,
    ComparisonView,
    Dialog,
    Icon,
    LoadError,
    NeedsConnection,
    Page,
    RouterLink,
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
        <div class="configuration-bar">
          @if (views().length > 1) {
            <nx-segments label="Entorno" [options]="views()" [value]="view()" (valueChange)="show($event)" />
          }
          @if (configuration(); as shown) {
            @if (shown.published; as published) {
              <a class="version-link" [routerLink]="[environment(), 'versions']">
                <nx-badge class="plain-badge" kind="off">Versión {{ published.version }}</nx-badge>
                <nx-icon name="chevron" [size]="18" />
              </a>
            } @else {
              <nx-badge class="version-link" kind="off" icon="clock">Sin publicar</nx-badge>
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
            <nx-variable-list heading="Secretos" [variables]="secrets()" [missing]="shown.missing" [dates]="dates()" />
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
              [place]="current.component.name + ' · ' + current.component.project.name"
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
      </nx-dialog>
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
  protected readonly choosing = signal(false);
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
    void this.navigate({ environment: view, variable: null }, true);
  }

  protected edit(name: string | null) {
    void this.navigate({ variable: name }, name === null);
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
    return outcome && 'value' in outcome ? outcome.value : undefined;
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
