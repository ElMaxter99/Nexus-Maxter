import { Component, computed, input, model } from '@angular/core';
import { plural } from '../core/text';
import { Note } from '../ui/note';
import type { Report } from './link';

const labels = { added: 'Nueva', changed: 'Cambia' } as const;

export type Choices = Partial<Record<string, 'keep' | 'remove'>>;

/** What the server would change. What only it has is for the person to decide. */
@Component({
  selector: 'nx-server-changes',
  imports: [Note],
  template: `
    @for (name of extra(); track name) {
      <div class="only-server" role="group" [attr.aria-label]="name">
        <nx-note kind="wait" icon="warning">Solo está en el servidor</nx-note>
        <strong class="mono variable-name">{{ name }}</strong>
        <div class="connect-actions">
          <button class="button" type="button" [attr.aria-pressed]="choices()[name] === 'keep'" (click)="choose(name, 'keep')">Conservar</button>
          <button class="button" type="button" [attr.aria-pressed]="choices()[name] === 'remove'" (click)="choose(name, 'remove')">Quitar</button>
        </div>
      </div>
    }
    @if (rest().length) {
      <ul class="connect-changes" aria-label="Cambios">
        @for (one of rest(); track one.name) {
          <li>
            <strong class="mono variable-name lines">{{ one.name }}</strong>
            <span class="muted">{{ one.label }}</span>
          </li>
        }
      </ul>
    }
    <span class="muted">{{ same() }}</span>
  `,
})
export class ServerChanges {
  readonly report = input.required<Report>();
  readonly choices = model.required<Choices>();
  protected readonly extra = computed(() => onlyInServer(this.report()));
  protected readonly rest = computed(() =>
    (this.report().differences ?? []).flatMap(({ name, change }) =>
      change === 'removed' ? [] : [{ name, label: labels[change] }],
    ),
  );
  protected readonly same = computed(() =>
    plural((this.report().total ?? 0) - this.rest().length, 'igual', 'iguales'),
  );

  protected choose(name: string, choice: 'keep' | 'remove') {
    this.choices.update((choices) => ({ ...choices, [name]: choice }));
  }
}

export const onlyInServer = ({ differences = [] }: Report) =>
  differences.filter(({ change }) => change === 'removed').map(({ name }) => name);
