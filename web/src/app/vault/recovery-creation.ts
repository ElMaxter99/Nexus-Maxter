import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Attempt } from '../access/attempt';
import { cancelled } from '../core/confirmation';
import { type BackLink, Page } from '../shell/page';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { CodeCard } from './code-card';
import { hideoutLabels } from './hideouts';
import { cleanCode, createCode, groupsOf } from './recovery-code';
import { type Hideout, Vault } from './vault';

const NEEDED = 2;
const headings = ['Código de recuperación', 'Comprobar el código', 'Dónde lo guardas'];

@Component({
  selector: 'nx-recovery-creation',
  imports: [CodeCard, Field, Icon, Note, Page, SubmitButton],
  template: `
    <nx-page [heading]="headings[step() - 1] ?? ''" [back]="back()">
      <div class="column vault">
        <div class="steps">
          @for (name of headings; track name; let index = $index) {
            <i [class.done]="index < step()"></i>
          }
          {{ step() }} de {{ headings.length }}
        </div>
        @if (step() === 1) {
          <nx-code-card [code]="code" [printable]="true" />
          <div class="actions wide-only">
            <button class="button primary" type="button" (click)="step.set(2)">Ya lo tengo guardado</button>
          </div>
        } @else if (step() === 2) {
          <form class="column" id="code-check" (submit)="$event.preventDefault(); compare()">
            <div class="halves">
              @for (question of questions; track question.index) {
                <nx-field
                  [label]="'Grupo ' + (question.index + 1)"
                  [mono]="true"
                  [maxLength]="7"
                  [focused]="$first"
                  [(value)]="question.typed"
                  (valueChange)="wrong.set(false)"
                  [error]="wrong() && !matches(question) ? 'No coincide' : undefined"
                />
              }
            </div>
            <div class="actions wide-only">
              <button class="button primary" type="submit" [disabled]="!answered()">Comprobar</button>
              <button class="button ghost" type="button" (click)="step.set(1)">
                <nx-icon name="eye" [size]="18" />
                Ver el código
              </button>
            </div>
          </form>
        } @else {
          @if (attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <div class="list" role="group" aria-label="Dónde lo guardas">
            @for (place of hideouts; track place.value) {
              <label class="plain-line check-row">
                <nx-icon [name]="place.icon" [size]="20" />
                <span class="lines">{{ place.label }}</span>
                <input
                  type="checkbox"
                  [checked]="places().includes(place.value)"
                  [disabled]="attempt.busy()"
                  (change)="toggle(place.value)"
                />
              </label>
            }
          </div>
          <strong class="places-count" role="status" [class.enough]="enough()">
            {{ counted() }} de {{ needed }}
          </strong>
          <div class="actions wide-only">
            <button nxSubmit type="button" busyLabel="Guardando" [busy]="attempt.busy()" [disabled]="!enough() || attempt.locked()" (click)="finish()">Terminar</button>
          </div>
        }
      </div>
      <ng-container foot>
        @if (step() === 1) {
          <button class="button primary phone-only" type="button" (click)="step.set(2)">Ya lo tengo guardado</button>
        } @else if (step() === 2) {
          <button class="button primary phone-only" type="submit" form="code-check" [disabled]="!answered()">Comprobar</button>
          <button class="button ghost phone-only" type="button" (click)="step.set(1)">
            <nx-icon name="eye" [size]="18" />
            Ver el código
          </button>
        } @else {
          <button nxSubmit class="phone-only" type="button" busyLabel="Guardando" [busy]="attempt.busy()" [disabled]="!enough() || attempt.locked()" (click)="finish()">Terminar</button>
        }
      </ng-container>
    </nx-page>
  `,
})
export class RecoveryCreation {
  private readonly vault = inject(Vault);
  protected readonly attempt = new Attempt();
  readonly back = input.required<BackLink>();
  readonly created = output<void>();

  protected readonly headings = headings;
  protected readonly hideouts = hideoutLabels;
  protected readonly needed = NEEDED;
  protected readonly code = createCode();
  protected readonly step = signal(1);
  protected readonly wrong = signal(false);
  protected readonly questions = [1, 4].map((index) => ({
    index,
    group: groupsOf(this.code)[index] ?? '',
    typed: signal(''),
  }));
  protected readonly answered = computed(() => this.questions.every(({ typed }) => typed().trim()));
  protected readonly places = signal<Hideout[]>([]);
  protected readonly enough = computed(() => this.places().length >= NEEDED);
  protected readonly counted = computed(() => Math.min(this.places().length, NEEDED));

  protected matches({ group, typed }: (typeof this.questions)[number]) {
    return cleanCode(typed()) === group;
  }

  protected compare() {
    const right = this.questions.every((question) => this.matches(question));
    this.wrong.set(!right);
    if (right) this.step.set(3);
  }

  protected toggle(place: Hideout) {
    this.places.update((places) =>
      places.includes(place) ? places.filter((one) => one !== place) : [...places, place],
    );
  }

  protected async finish() {
    let outcome: unknown = cancelled;
    const done = await this.attempt.run(async () => {
      outcome = await this.vault.create(this.code, this.places());
    }, 'GitHub');
    if (done && outcome !== cancelled) this.created.emit();
  }
}
