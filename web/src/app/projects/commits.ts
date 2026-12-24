import { Component, input } from '@angular/core';
import { displayName, relativeTime } from '../core/text';
import { type Commit, shortCommit } from './project-details';

@Component({
  selector: 'nx-commits',
  template: `
    <ul class="list">
      @for (commit of commits(); track commit.commit) {
        <li>
          <a class="row commit" [href]="commit.url" target="_blank" rel="noopener">
            <span class="lines">
              <span class="label-main">{{ commit.title }}</span>
              <span class="label-sub">
                <span class="mono">{{ short(commit.commit) }}</span>
                @if (commit.createdAt; as date) {
                  {{ when(date) }}
                }
              </span>
            </span>
          </a>
        </li>
      }
    </ul>
  `,
})
export class Commits {
  readonly commits = input.required<Commit[]>();
  protected readonly short = shortCommit;
  protected readonly when = (date: string) => displayName(relativeTime(date));
}
