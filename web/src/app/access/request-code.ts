import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Field } from '../ui/field';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { AccessFlow } from './access-flow';
import { Attempt } from './attempt';
import { Gate } from './gate';
import { type CodePurpose, codePaths } from './purpose';

@Component({
  imports: [Field, Gate, Note, SubmitButton],
  template: `
    <nx-gate
      back="/login"
      [icon]="purpose() === 'access' ? 'mail' : 'key'"
      [heading]="purpose() === 'access' ? 'Entrar con un código' : 'Recuperar contraseña'"
    >
      <form (submit)="$event.preventDefault(); request()">
        @if (attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        <nx-field
          label="Usuario o correo"
          name="username"
          autocomplete="username"
          [focused]="true"
          [(value)]="identifier"
          [disabled]="attempt.busy()"
        />
        <button
          nxSubmit
          class="wide"
          busyLabel="Enviando"
          [busy]="attempt.busy()"
          [disabled]="attempt.locked() || !identifier().trim()"
        >
          Enviar código
        </button>
      </form>
    </nx-gate>
  `,
})
export class RequestCode {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly flow = inject(AccessFlow);
  readonly purpose = input.required<CodePurpose>();
  protected readonly paths = computed(() => codePaths[this.purpose()]);
  protected readonly identifier = this.flow.identifier;
  protected readonly attempt = new Attempt();

  protected async request() {
    const identifier = this.identifier().trim();
    const requested = await this.attempt.run(async () => {
      if (!identifier) throw new ApiProblem('invalidRequest');
      await this.api.post(this.paths().request, { identifier });
    });
    if (!requested) return;
    this.flow.codeRequested(identifier);
    await this.router.navigateByUrl(this.paths().redeemPage);
  }
}
