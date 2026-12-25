import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  Injector,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Passkeys } from '../core/passkeys';
import { Passwords } from '../core/password';
import { SessionStore } from '../core/session';
import { attemptsText } from '../core/text';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import type { OpenSession } from './account-details';

@Component({
  selector: 'nx-close-sessions',
  imports: [Dialog, Field, Icon, Note, SubmitButton],
  template: `
    <nx-dialog [label]="title()" (closed)="dismissed.emit()">
      <h2>{{ title() }}</h2>
      @if (withPasskey()) {
        <div class="stack">
          @if (passkeyAttempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <div class="stack tight">
            <div class="actions">
              <button class="button" type="button" (click)="dismissed.emit()">Cancelar</button>
              <button
                nxSubmit
                class="grow"
                type="button"
                busyLabel="Esperando"
                autofocus
                [busy]="passkeyAttempt.busy()"
                [disabled]="passkeyAttempt.locked()"
                (click)="closeWithPasskey()"
              >
                <nx-icon name="passkey" [size]="18" />
                Usar passkey
              </button>
            </div>
            @if (!passkeyAttempt.busy()) {
              <button class="button ghost wide" type="button" (click)="choosePassword(true)">
                <nx-icon name="lock" [size]="18" />
                Usar contraseña
              </button>
            }
          </div>
        </div>
      } @else {
        <form (submit)="$event.preventDefault(); closeWithPassword()">
          @if (!wrong() && attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <nx-field
            label="Contraseña"
            name="password"
            kind="password"
            autocomplete="current-password"
            [focused]="true"
            [value]="password()"
            (valueChange)="password.set($event); wrong.set(undefined)"
            [error]="wrong()"
            [disabled]="attempt.busy()"
          />
          <div class="stack tight">
            <div class="actions">
              <button class="button" type="button" (click)="dismissed.emit()">Cancelar</button>
              <button
                nxSubmit
                class="grow"
                busyLabel="Cerrando"
                [busy]="attempt.busy()"
                [disabled]="attempt.locked() || !password()"
              >
                {{ session() ? 'Cerrar sesión' : 'Cerrar sesiones' }}
              </button>
            </div>
            @if (passkeyAllowed() && !attempt.busy()) {
              <button class="button ghost wide" type="button" (click)="choosePassword(false)">
                <nx-icon name="passkey" [size]="18" />
                Usar passkey
              </button>
            }
          </div>
        </form>
      }
    </nx-dialog>
  `,
})
export class CloseSessions {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly api = inject(Api);
  private readonly passwords = inject(Passwords);
  private readonly passkeys = inject(Passkeys);
  private readonly username = inject(SessionStore).current()?.user.username ?? '';
  protected readonly attempt = new Attempt();
  protected readonly passkeyAttempt = new Attempt();
  protected readonly password = signal('');
  protected readonly wrong = signal<string | undefined>(undefined);
  private readonly passwordChosen = signal(false);

  readonly session = input<OpenSession>();
  readonly others = input.required<number>();
  readonly hasPasskeys = input.required<boolean>();
  /** A callback, because it has to run even if the dialog is dismissed before the answer. */
  readonly whenClosed = input.required<(closed: number) => void>();
  readonly dismissed = output<void>();

  protected readonly passkeyAllowed = computed(() => this.passkeys.supported && this.hasPasskeys());
  protected readonly withPasskey = computed(() => this.passkeyAllowed() && !this.passwordChosen());
  protected readonly title = computed(() => {
    const session = this.session();
    return session
      ? `¿Cerrar la sesión de ${session.device.split(',')[0]}?`
      : `¿Cerrar las otras ${this.others()} sesiones?`;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.passkeys.stopWaiting());
  }

  protected choosePassword(chosen: boolean) {
    this.passwordChosen.set(chosen);
    afterNextRender(
      () => this.element.nativeElement.querySelector<HTMLElement>('[autofocus]')?.focus(),
      { injector: this.injector },
    );
  }

  protected async closeWithPasskey() {
    await this.passkeyAttempt.run(async () => {
      const answer = await this.passkeys.answer('/account/confirmation/passkey/options');
      await this.close({ method: 'passkey', answer });
    });
  }

  protected async closeWithPassword() {
    this.wrong.set(undefined);
    await this.attempt.run(async () => {
      const proof = await this.passwords.prove(this.username, this.password());
      try {
        await this.close({ method: 'password', proof });
      } catch (error) {
        if (error instanceof ApiProblem && error.code === 'invalidCredentials') {
          this.wrong.set(`Contraseña incorrecta${attemptsText(error.details.attemptsLeft)}`);
        }
        throw error;
      }
    });
  }

  private async close(confirmation: object) {
    const sessionId = this.session()?.id;
    const { closed } = await this.api.post<{ closed: number }>('/account/sessions/close', {
      ...confirmation,
      ...(sessionId && { sessionId }),
    });
    this.whenClosed()(closed);
  }
}
