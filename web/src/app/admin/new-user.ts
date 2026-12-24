import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import type { Role } from '../core/session';
import { displayName, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { SubmitButton } from '../ui/submit-button';
import { roleNames, type UserDetails } from './user-details';

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,38}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Component({
  imports: [Field, Note, Page, Segments, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); invite()">
      <nx-page heading="Nuevo usuario" [back]="back" [form]="true" [task]="true">
        @if (!taken() && attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        <nx-field
          label="Usuario"
          [focused]="true"
          [value]="username()"
          (valueChange)="edit(username, $event)"
          [error]="taken()?.code === 'usernameTaken' ? takenText() : undefined"
          [disabled]="attempt.busy()"
        />
        <nx-field
          label="Correo"
          kind="email"
          [value]="email()"
          (valueChange)="edit(email, $event)"
          [error]="taken()?.code === 'emailTaken' ? takenText() : undefined"
          [disabled]="attempt.busy()"
        />
        <div>
          <span class="label" aria-hidden="true">Rol</span>
          <nx-segments
            label="Rol"
            [options]="roles"
            [(value)]="role"
            [disabled]="attempt.busy()"
          />
        </div>
        <button
          foot
          nxSubmit
          busyLabel="Invitando"
          [busy]="attempt.busy()"
          [disabled]="!valid() || !!taken()"
        >
          Crear e invitar
        </button>
      </nx-page>
    </form>
  `,
})
export class NewUser {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  protected readonly back = { path: '/users', label: 'Usuarios' };
  protected readonly roles = (['user', 'superadmin'] as const).map((value) => ({
    value,
    label: roleNames[value],
  }));
  protected readonly username = signal('');
  protected readonly email = signal('');
  protected readonly role = signal<Role>('user');
  protected readonly attempt = new Attempt();
  protected readonly taken = signal<ApiProblem | undefined>(undefined);
  protected readonly takenText = computed(() => problemText(this.taken()));
  protected readonly valid = computed(
    () => USERNAME.test(this.username().trim().toLowerCase()) && EMAIL.test(this.email().trim()),
  );

  protected edit(field: { set: (value: string) => void }, value: string) {
    field.set(value);
    this.taken.set(undefined);
  }

  protected async invite() {
    if (!this.valid()) return;
    let invited: UserDetails | undefined;
    await this.attempt.run(async () => {
      try {
        const result = await this.confirmation.guard(() =>
          this.api.post<UserDetails>('/admin/users', {
            username: this.username(),
            email: this.email(),
            role: this.role(),
          }),
        );
        if (result !== cancelled) invited = result;
      } catch (error) {
        const isTaken =
          error instanceof ApiProblem && ['emailTaken', 'usernameTaken'].includes(error.code);
        if (isTaken) this.taken.set(error);
        throw error;
      }
    });
    if (!invited) return;
    await this.router.navigateByUrl('/users');
    this.toasts.show(`Invitación enviada a ${displayName(invited.username)}`);
  }
}
