import { Component, computed, input } from '@angular/core';
import { EnvironmentTag } from '../ui/environment-tag';
import { acceptsText, type EnvironmentWorkflows, environmentNames } from './setup';

@Component({
  selector: 'nx-workflow-list',
  imports: [EnvironmentTag],
  template: `
    <ul class="list">
      @for (row of rows(); track row.name) {
        <li class="row short">
          <nx-environment-tag [name]="row.name" />
          <span class="lines">
            <span class="file-name mono">{{ row.workflow.file }}</span>
            <span class="label-sub">{{ acceptsText(row.workflow) }}</span>
          </span>
        </li>
      }
    </ul>
  `,
})
export class WorkflowList {
  readonly workflows = input.required<EnvironmentWorkflows>();
  protected readonly acceptsText = acceptsText;
  protected readonly rows = computed(() =>
    environmentNames.flatMap((name) => {
      const workflow = this.workflows()[name];
      return workflow ? [{ name, workflow }] : [];
    }),
  );
}
