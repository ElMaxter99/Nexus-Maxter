import { booleanAttribute, Component, computed, input, output, signal } from '@angular/core';
import { Attempt } from '../access/attempt';
import { ApiProblem } from '../core/api';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { readCode } from './recovery-code';

let created = 0;

/** Asks for the whole code. What it is for is decided by whoever shows it. */
@Component({
  selector: 'nx-code-form',
  imports: [NeedsConnection, Note, SubmitButton],
  template: `
    @if (attempt.notice(); as notice) {
      <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
    }
    <form class="column" (submit)="$event.preventDefault(); send()">
      <div class="titled">
        <label class="label" [for]="id">{{ label() }}</label>
        <textarea
          class="input area mono code-input"
          rows="2"
          autofocus
          autocomplete="off"
          autocapitalize="characters"
          autocorrect="off"
          spellcheck="false"
          maxlength="80"
          [id]="id"
          [value]="typed()"
          [disabled]="attempt.busy()"
          [attr.aria-invalid]="attempt.codeError() ? true : null"
          [attr.aria-describedby]="attempt.codeError() ? id + '-error' : null"
          (input)="typed.set($any($event.target).value); attempt.clear()"
          (keydown.enter)="$event.preventDefault(); send()"
        ></textarea>
        <span class="field-error" role="alert" [id]="id + '-error'" [hidden]="!attempt.codeError()">{{
          attempt.codeError()
        }}</span>
      </div>
      <div class="actions code-form-actions">
        <button nxNeedsConnection nxSubmit busyLabel="Comprobando" [busy]="attempt.busy()" [disabled]="!ready()">
          {{ action() }}
        </button>
        @if (forgettable()) {
          <button class="button ghost" type="button" [disabled]="attempt.busy()" (click)="forgotten.emit()">
            No lo tengo
          </button>
        }
      </div>
    </form>
  `,
})
export class CodeForm {
  protected readonly attempt = new Attempt();
  protected readonly id = `recovery-code-${++created}`;
  readonly label = input('Código');
  readonly action = input('Continuar');
  readonly forgettable = input(false, { transform: booleanAttribute });
  /** Fails with invalidCode when it is not the one in use. */
  readonly accept = input.required<(code: string) => Promise<unknown>>();
  readonly forgotten = output<void>();
  protected readonly typed = signal('');
  protected readonly ready = computed(() => !!this.typed().trim() && !this.attempt.locked());

  protected send() {
    if (!this.ready()) return;
    return this.attempt.run(async () => {
      const code = readCode(this.typed());
      if (!code) throw new ApiProblem('invalidCode');
      await this.accept()(code);
    }, 'GitHub');
  }
}
