import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { PasswordFields } from '../access/password-fields';
import { Api, ApiProblem } from '../core/api';
import { type Cancelled, Confirmation, cancelled } from '../core/confirmation';
import { Passwords } from '../core/password';
import { SessionStore } from '../core/session';
import { Toasts } from '../core/toasts';
import { groupPage } from '../settings/groups';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';

@Component({
  imports: [Field, Note, Page, PasswordFields, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page heading="Cambiar contraseña" [back]="back" [form]="true" [task]="true">
        @if (!wrong() && attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        <nx-field
          label="Contraseña actual"
          name="password"
          kind="password"
          autocomplete="current-password"
          [value]="current()"
          (valueChange)="current.set($event); wrong.set(false)"
          [error]="wrong() ? 'Contraseña incorrecta' : undefined"
          [disabled]="attempt.busy()"
        />
        <nx-password-fields
          [username]="username"
          [(password)]="password"
          [disabled]="attempt.busy()"
        />
        <button
          foot
          nxSubmit
          busyLabel="Guardando"
          [busy]="attempt.busy()"
          [disabled]="!ready()"
        >
          Guardar
        </button>
      </nx-page>
    </form>
  `,
})
export class ChangePassword {
  private readonly api = inject(Api);
  private readonly passwords = inject(Passwords);
  private readonly confirmation = inject(Confirmation);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  protected readonly back = groupPage('security');
  protected readonly username = inject(SessionStore).current()?.user.username ?? '';
  protected readonly fields = viewChild.required(PasswordFields);
  protected readonly current = signal('');
  protected readonly password = signal('');
  protected readonly wrong = signal(false);
  protected readonly attempt = new Attempt();
  protected readonly ready = computed(
    () => this.current() !== '' && this.fields().ready() && !this.attempt.locked(),
  );

  protected async save() {
    let result: Cancelled | undefined;
    const finished = await this.attempt.run(async () => {
      const [currentProof, password] = await Promise.all([
        this.passwords.prove(this.username, this.current()),
        this.passwords.create(this.password()),
      ]);
      try {
        result = (await this.confirmation.guard(() =>
          this.api.put('/account/password', { currentProof, password }),
        )) as Cancelled | undefined;
      } catch (error) {
        this.wrong.set(error instanceof ApiProblem && error.code === 'invalidCredentials');
        throw error;
      }
    });
    if (!finished || result === cancelled) return;
    await this.router.navigateByUrl(this.back.path);
    this.toasts.show('Contraseña cambiada');
  }
}
