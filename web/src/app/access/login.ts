import { Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Accounts } from '../core/accounts';
import { Api, ApiProblem } from '../core/api';
import { matchesMedia } from '../core/media';
import { Passkeys } from '../core/passkeys';
import { Passwords } from '../core/password';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { version } from '../core/version';
import { PhonePanel } from '../phone/phone-panel';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { AccessFlow } from './access-flow';
import { Attempt } from './attempt';
import { Gate } from './gate';

@Component({
  imports: [Field, Gate, Icon, Note, PhonePanel, RouterLink, SubmitButton],
  template: `
    <nx-gate
      [heading]="returning() ? 'Volver a entrar' : adding() ? 'Añadir cuenta' : 'Nexus'"
      [version]="adding() ? undefined : version"
      [compact]="adding()"
      [account]="returning()"
      [stepped]="adding()"
      (stepBack)="cancel()"
    >
      <form (submit)="$event.preventDefault(); signIn()">
        <div class="stack">
          @if (notice(); as notice) {
            <nx-note [kind]="notice.kind" [icon]="notice.icon">{{ notice.text }}</nx-note>
          } @else if (session.endedElsewhere()) {
            <nx-note kind="wait" icon="warning">Se ha cerrado tu sesión</nx-note>
          }
          @if (session.resumeAt()) {
            <nx-note kind="plain" icon="laptop">Entra para aprobar el ordenador</nx-note>
          }
          @if (returning(); as known) {
            <input class="visually-hidden" type="text" name="username" autocomplete="username" tabindex="-1" aria-hidden="true" readonly [value]="known.username" />
          } @else {
            <nx-field
              label="Usuario o correo"
              name="username"
              autocomplete="username"
              [(value)]="identifier"
              [disabled]="attempt.busy() || passkeyAttempt.busy()"
            />
          }
          <nx-field
            label="Contraseña"
            name="password"
            kind="password"
            autocomplete="current-password"
            [(value)]="password"
            [disabled]="attempt.busy() || passkeyAttempt.busy()"
          />
          <button
            nxSubmit
            class="wide"
            busyLabel="Entrando"
            [busy]="attempt.busy()"
            [disabled]="attempt.locked() || passkeyAttempt.busy()"
          >
            Entrar
          </button>
          <a class="text-link centered" routerLink="/recover">He olvidado la contraseña</a>
        </div>
      </form>
      <div class="stack while-idle" [attr.inert]="attempt.busy() ? '' : null">
        <span class="divider">o</span>
        <div class="stack tight">
          @if (passkeys.supported) {
            <button
              class="button wide"
              type="button"
              [disabled]="passkeyAttempt.busy() || passkeyAttempt.locked()"
              [attr.aria-busy]="passkeyAttempt.busy() || null"
              (click)="usePasskey()"
            >
              @if (passkeyAttempt.busy()) {
                <nx-icon name="spinner" [size]="18" />
                Esperando a la passkey
              } @else {
                <nx-icon name="passkey" [size]="18" />
                Entrar con passkey
              }
            </button>
          }
          <a class="button wide" routerLink="/login/code">
            <nx-icon name="mail" [size]="18" />
            Entrar con un código
          </a>
        </div>
      </div>
      @if (wide()) {
        <ng-container aside>
          <span class="gate-line"></span>
          <nx-phone-panel />
        </ng-container>
      }
    </nx-gate>
  `,
})
export class Login {
  readonly adding = input(false);
  readonly user = input<string>();
  private readonly accounts = inject(Accounts);
  private readonly router = inject(Router);
  protected readonly returning = computed(() =>
    this.adding() ? this.accounts.find(this.user()) : undefined,
  );
  protected readonly version = version;
  private readonly api = inject(Api);
  private readonly passwords = inject(Passwords);
  protected readonly session = inject(SessionStore);
  protected readonly passkeys = inject(Passkeys);
  protected readonly wide = matchesMedia('(min-width: 768px)');
  protected readonly attempt = new Attempt();
  protected readonly passkeyAttempt = new Attempt();
  protected readonly identifier = inject(AccessFlow).identifier;
  protected readonly password = signal('');
  protected readonly notice = computed(
    () =>
      this.attempt.notice() ??
      this.passkeyAttempt.notice() ??
      (this.session.unreachable()
        ? { kind: 'bad' as const, text: problemText(new ApiProblem('offline')), icon: undefined }
        : undefined),
  );

  constructor() {
    effect(() => {
      if (this.adding()) this.identifier.set(this.returning()?.username ?? '');
    });
    inject(DestroyRef).onDestroy(() => this.passkeys.stopWaiting());
  }

  protected cancel() {
    const url = this.accounts.cameFrom() ?? '/';
    this.accounts.stopAdding();
    return this.router.navigateByUrl(url);
  }

  protected async usePasskey() {
    this.attempt.clear();
    await this.passkeyAttempt.run(async () => {
      await this.passkeys.enter();
      await this.session.enter();
    });
  }

  protected async signIn() {
    this.passkeyAttempt.clear();
    const identifier = this.identifier().trim();
    const password = this.password();
    const signedIn = await this.attempt.run(async () => {
      if (!identifier || !password) throw new ApiProblem('invalidCredentials');
      const proof = await this.passwords.prove(identifier, password);
      await this.api.post('/auth/password/login', { identifier, proof });
      await this.session.enter();
    });
    if (!signedIn && !this.session.unreachable()) this.password.set('');
  }
}
