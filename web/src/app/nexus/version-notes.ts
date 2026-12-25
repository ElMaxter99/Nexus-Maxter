import { Component, computed, input } from '@angular/core';
import type { ReleaseNotes } from '../deploy/deployment';
import { changesOf } from './nexus';

const SHOWN = 8;

@Component({
  selector: 'nx-version-notes',
  template: `
    <ul class="version-notes">
      @for (change of shown(); track $index) {
        <li>
          <span class="kind" [class.feature]="change.kind === 'Función'">{{ change.kind }}</span>
          <span class="lines">{{ change.title }}</span>
        </li>
      }
    </ul>
    @if (more()) {
      <span class="muted">{{ more() }} más</span>
    }
  `,
})
export class VersionNotes {
  readonly notes = input.required<ReleaseNotes | null>();
  private readonly changes = computed(() => changesOf(this.notes()));
  protected readonly shown = computed(() => this.changes().slice(0, SHOWN));
  protected readonly more = computed(() => Math.max(0, this.changes().length - SHOWN));
}
