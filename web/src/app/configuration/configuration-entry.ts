import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { plural } from '../core/text';
import type { EnvironmentName } from '../projects/project-details';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { type Configuration, configurationPath, isSet } from './configuration';

@Component({
  selector: 'nx-configuration-entry',
  imports: [Badge, Icon, RouterLink],
  template: `
    @if (summary(); as shown) {
      <a class="card configuration-entry" [routerLink]="['/components', componentId(), 'configuration']">
        <span class="tile"><nx-icon name="key" [size]="18" /></span>
        <span class="lines">
          <span class="label-main">Configuración</span>
          <span class="label-sub">{{ shown.text }}</span>
        </span>
        @if (shown.missing; as missing) {
          <nx-badge kind="bad" icon="warning">Falta{{ missing > 1 ? 'n' : '' }} {{ missing }}</nx-badge>
        }
        <nx-icon name="chevron" [size]="18" />
      </a>
    }
  `,
})
export class ConfigurationEntry {
  private readonly api = inject(Api);
  readonly componentId = input.required<string>();
  readonly environments = input.required<EnvironmentName[]>();

  private readonly configurations = createLoader(async () => {
    const found = await Promise.allSettled(
      this.environments().map(async (name) => ({
        name,
        ...(await this.api.get<Configuration>(configurationPath(this.componentId(), name))),
      })),
    );
    return found.flatMap((outcome) => (outcome.status === 'fulfilled' ? [outcome.value] : []));
  });
  /** Nothing until its configuration can be managed from here. */
  protected readonly summary = computed(() => {
    const configurations = this.configurations.value();
    if (!configurations?.length) return undefined;
    return {
      text: configurations
        .map(({ name, variables }, index) => {
          const count = variables.filter(isSet).length;
          const amount = index === 0 ? plural(count, 'variable', 'variables') : count;
          return `${amount} en ${name.toUpperCase()}`;
        })
        .join(' · '),
      missing: configurations.reduce((sum, { missing }) => sum + missing.length, 0),
    };
  });
}
