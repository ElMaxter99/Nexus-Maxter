import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { type TemplateTarget, targetNames } from './setup';

type Versions = { template: { version: number }; installed: number | null };

@Component({
  selector: 'nx-component-workflows',
  imports: [Badge, Icon, RouterLink],
  host: { class: 'column' },
  template: `
    <h2>Workflows</h2>
    <div class="list">
      <a class="row" [routerLink]="['/components', id(), 'workflows']">
        <span class="lines">
          <span class="label-main">{{ name() }}</span>
          @if (versions.value()?.installed; as installed) {
            <span class="label-sub">Versión {{ installed }}</span>
          }
        </span>
        @if (badge(); as badge) {
          <nx-badge [kind]="badge.kind">{{ badge.label }}</nx-badge>
        } @else if (!versions.value()) {
          <span class="skeleton pill" aria-busy="true"></span>
        }
        <nx-icon class="chevron" name="chevron" [size]="18" />
      </a>
    </div>
  `,
})
export class ComponentWorkflows {
  private readonly api = inject(Api);
  readonly id = input.required<string>();
  readonly target = input.required<TemplateTarget>();
  protected readonly name = computed(() => targetNames[this.target()]);
  protected readonly versions = createLoader(() =>
    this.api.get<Versions>(`/setup/components/${this.id()}`),
  );
  protected readonly badge = computed(() => {
    if (this.versions.failure()) return { kind: 'off', label: 'Sin datos' } as const;
    const { template, installed = null } = this.versions.value() ?? {};
    if (!template || installed === null) return undefined;
    return installed < template.version
      ? ({ kind: 'wait', label: `Versión ${template.version}` } as const)
      : ({ kind: 'ok', label: 'Al día' } as const);
  });
}
