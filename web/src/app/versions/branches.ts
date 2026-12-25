import { Component, computed, input } from '@angular/core';
import { Dot, type DotStatus } from '../deploy/dot';
import { shortCommit } from '../deploy/wording';
import { Icon } from '../ui/icon';
import type { Version } from './version';

/** The branches and the tag as they have ended in GitHub. */
@Component({
  selector: 'nx-branches',
  imports: [Dot, Icon],
  template: `
    <ul class="list checks merges">
      @for (row of rows(); track $index) {
        <li>
          <nx-dot [status]="row.dot" />
          @if (row.into) {
            <span class="lines mono">
              <span>{{ row.from }}</span>
              <nx-icon name="chevron" [size]="14" />
              <span class="visually-hidden">en</span>
              <strong>{{ row.into }}</strong>
            </span>
          } @else {
            <span class="lines mono">
              <nx-icon name="tag" [size]="16" />
              <strong>{{ row.from }}</strong>
            </span>
            <span class="mono muted">{{ row.commit }}</span>
          }
        </li>
      }
    </ul>
  `,
})
export class Branches {
  readonly version = input.required<Version>();
  protected readonly rows = computed(() => {
    const { status, tag, target, commit, merges } = this.version();
    const created = status === 'created';
    const dot: DotStatus = created ? 'succeeded' : 'none';
    const branches = merges.map(({ from, into }) => ({ from, into, commit: '', dot }));
    const afterTarget = merges.findIndex(({ into }) => into === target) + 1;
    const tagged = { from: tag, into: '', commit: created ? shortCommit(commit) : '', dot };
    return branches.toSpliced(afterTarget, 0, tagged);
  });
}
