import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { relativeTime } from '../core/text';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import type { IconName } from '../ui/icons';
import { TargetIcon } from '../ui/target-icon';
import {
  type ComponentDetails,
  deployedLabel,
  hasFailedCheck,
  lastCheck,
  type StateBadge,
  stateBadge,
  targetNames,
} from './project-details';

@Component({
  selector: 'nx-component-row',
  imports: [Badge, EnvironmentTag, RouterLink, TargetIcon],
  template: `
    <a class="row component" [routerLink]="['/components', component().id]">
      <nx-target-icon [target]="component().target" [small]="true" />
      <span class="lines">
        <span class="label-main">{{ component().name }}</span>
        <span class="label-sub">{{ detail() }}</span>
      </span>
      @if (checking() && !checkedAt()) {
        <span class="skeleton pill"></span>
      } @else {
        <nx-badge [kind]="badge().kind" [icon]="badge().icon">{{ badge().label }}</nx-badge>
      }
      @if (versions().length) {
        <span class="version-pairs">
          @for (environment of versions(); track environment.name) {
            <span class="version">
              <nx-environment-tag [name]="environment.name" />
              <span class="mono">{{ environment.version }}</span>
            </span>
          }
        </span>
      }
    </a>
  `,
})
export class ComponentRow {
  readonly component = input.required<ComponentDetails>();
  readonly checking = input(false);
  readonly prepared = input<string>();
  protected readonly checkedAt = computed(() => lastCheck(this.component()));
  private readonly failed = computed(() => hasFailedCheck(this.component()));
  protected readonly badge = computed((): StateBadge & { icon?: IconName } => {
    if (this.failed()) return stateBadge({ kind: 'unknown' });
    const { state } = this.component();
    const urgent = ['running', 'failed', 'awaitingApproval'].includes(state.kind);
    const prepared = this.prepared();
    return prepared && !urgent
      ? { kind: 'wait', label: `${prepared} lista`, icon: 'tag' }
      : stateBadge(state);
  });
  protected readonly detail = computed(() => {
    const checkedAt = this.checkedAt();
    if (!this.failed() || !checkedAt) return targetNames[this.component().target];
    return `Último dato: ${relativeTime(checkedAt).replace('hoy, ', '')}`;
  });
  protected readonly versions = computed(() =>
    this.component().environments.flatMap((environment) => {
      const version = deployedLabel(environment);
      return version && environment.checkedAt && !this.failed()
        ? [{ name: environment.name, version }]
        : [];
    }),
  );
}
