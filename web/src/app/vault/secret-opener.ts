import { Component, DestroyRef, inject, input, type OnInit, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiProblem } from '../core/api';
import { Passkeys } from '../core/passkeys';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { Vault, type VaultState } from './vault';

/** Asks for the passkey every time a secret has to be opened. */
@Component({
  selector: 'nx-secret-opener',
  imports: [Dialog, Icon, Note, RouterLink],
  template: `
    <nx-dialog [label]="heading()" (closed)="closed.emit()">
      <h2 class="variable-name opener-heading">{{ heading() }}</h2>
      @if (unable()) {
        <nx-note kind="wait" icon="warning">Este dispositivo no abre secretos</nx-note>
        <div class="stack">
          @if (hasOthers()) {
            <button class="button" type="button" (click)="ask()">
              <nx-icon name="passkey" [size]="18" />
              Usar otra passkey
            </button>
          }
          <a class="button primary" [routerLink]="['/components', componentId(), 'configuration', 'recovery']">
            <nx-icon name="key" [size]="18" />
            Usar código de recuperación
          </a>
        </div>
      } @else if (failure(); as failure) {
        <nx-note [kind]="failure.kind">{{ failure.text }}</nx-note>
        <div class="actions">
          <button class="button" type="button" (click)="closed.emit()">Cancelar</button>
          <button class="button primary grow" type="button" (click)="ask()">
            <nx-icon name="retry" [size]="18" />
            Reintentar
          </button>
        </div>
      } @else {
        <div class="opener-wait" role="status">
          <span class="tile"><nx-icon name="passkey" [size]="22" /></span>
          <strong class="lines">Esperando tu passkey</strong>
          <nx-icon name="spinner" [size]="20" />
        </div>
        <button class="button" type="button" (click)="closed.emit()">Cancelar</button>
      }
    </nx-dialog>
  `,
})
export class SecretOpener implements OnInit {
  private readonly vault = inject(Vault);
  private readonly passkeys = inject(Passkeys);
  private readonly session = inject(SessionStore);
  readonly heading = input.required<string>();
  readonly componentId = input.required<string>();
  /** What to do with the key. The dialog stays open until it ends. */
  readonly use = input.required<(identity: string) => Promise<void>>();
  readonly closed = output<void>();
  protected readonly unable = signal(false);
  protected readonly hasOthers = signal(false);
  protected readonly failure = signal<{ kind: 'plain' | 'bad'; text: string } | undefined>(
    undefined,
  );
  private isOpen = true;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.isOpen = false;
      this.passkeys.stopWaiting();
    });
  }

  ngOnInit() {
    void this.ask();
  }

  protected async ask() {
    this.failure.set(undefined);
    this.unable.set(false);
    try {
      const identity = await this.identify(await this.vault.read());
      if (!identity || !this.isOpen) return;
      await this.use()(identity);
      if (this.isOpen) this.closed.emit();
    } catch (error) {
      if (this.isOpen) await this.explain(error);
    }
  }

  private async identify(state: VaultState) {
    this.hasOthers.set(Object.keys(state.keys).length > 0);
    if (!this.hasOthers()) throw new ApiProblem('passkeyUnable');
    return this.vault.open(state);
  }

  private async explain(error: unknown) {
    const code = error instanceof ApiProblem ? error.code : undefined;
    if (code === 'signedOut') await this.session.forget();
    else if (code === 'passkeyUnable' || code === 'passkeyMissing') this.unable.set(true);
    else if (code === 'passkeyDismissed') {
      this.failure.set({ kind: 'plain', text: 'Passkey cancelada' });
    } else {
      const text = code ? problemText(error, 'GitHub') : 'No se ha podido abrir';
      this.failure.set({ kind: 'bad', text });
    }
  }
}
