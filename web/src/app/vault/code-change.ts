import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { type Passkey, Passkeys } from '../core/passkeys';
import { type BackLink, Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { CopyButton } from '../ui/copy-button';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { Progress } from '../ui/progress';
import { SubmitButton } from '../ui/submit-button';
import { CodeCard } from './code-card';
import { CodeForm } from './code-form';
import { createCode, openCode } from './recovery-code';
import {
  countSecrets,
  type HiddenSecret,
  hiddenSecrets,
  type Rotated,
  rotate,
  type VaultContents,
} from './rotation';
import { type Activation, Vault } from './vault';
import { WrittenSecrets } from './written-secrets';

type Step = 'code' | 'hidden' | 'passkey' | 'renew' | 'done';
type Viewer = { viewer: string | null; activation: Activation | null };

/** Changes the code, or uses it to open the secrets again from a new passkey. */
@Component({
  imports: [
    Badge,
    CodeCard,
    CodeForm,
    CopyButton,
    Icon,
    Note,
    Page,
    Progress,
    RouterLink,
    SubmitButton,
    WrittenSecrets,
  ],
  template: `
    <nx-page [heading]="heading()" [back]="back()">
      <div class="column vault">
        @if (attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        @if (sealing.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        @switch (step()) {
          @case ('code') {
            <nx-code-form
              [label]="restores() ? 'Código' : 'Código actual'"
              [forgettable]="!restores()"
              [accept]="accept"
              (forgotten)="startWithoutCode()"
            />
          }
          @case ('hidden') {
            <nx-written-secrets [secrets]="hidden()" (finished)="write($event)" />
          }
          @case ('passkey') {
            <nx-note kind="ok">Código correcto</nx-note>
            @if (passkeys().length) {
              <ul class="list">
                @for (passkey of passkeys(); track passkey.id) {
                  <li class="row">
                    <span class="tile"><nx-icon name="passkey" [size]="19" /></span>
                    <span class="lines label-main">{{ passkey.name }}</span>
                  </li>
                }
              </ul>
            }
            <div class="actions wide-only">
              <button nxSubmit type="button" busyLabel="Esperando tu passkey" [busy]="attempt.busy()" (click)="activate()">
                <nx-icon name="passkey" [size]="18" />
                Activar passkey
              </button>
            </div>
          }
          @case ('renew') {
            @if (total(); as total) {
              <nx-progress label="Cifrando" [status]="ready() ? 'Cifrado con el código nuevo' : 'Cifrando con el código nuevo'" [done]="encrypted()" [total]="total" />
            }
            <nx-code-card [code]="code" [printable]="true" />
            <div class="actions wide-only">
              <button nxSubmit type="button" busyLabel="Guardando" [busy]="attempt.busy()" [disabled]="!canFinish()" (click)="finish()">Ya lo tengo guardado</button>
            </div>
          }
          @case ('done') {
            <nx-note kind="ok">Secretos recuperados</nx-note>
            <ul class="list">
              <li class="row">
                <span class="lines">
                  <span class="label-main">Código nuevo</span>
                  <span class="label-sub">El anterior ya no abre</span>
                </span>
                <nx-badge kind="ok">Guardado</nx-badge>
              </li>
              <li class="row">
                <span class="lines">
                  <span class="label-main">{{ activated()?.name }}</span>
                  <span class="label-sub">Passkey</span>
                </span>
                <nx-badge kind="ok">Activada</nx-badge>
              </li>
              @if (order(); as order) {
                <li class="row">
                  <span class="lines">
                    <span class="label-main">Raspberry</span>
                    <span class="label-sub">Passkey nueva</span>
                  </span>
                  <nx-copy-button class="copy-order" label="Copiar orden" [text]="order" />
                </li>
              }
            </ul>
            <div class="actions wide-only">
              <a class="button primary" [routerLink]="back().path">Ver configuración</a>
            </div>
          }
        }
      </div>
      <ng-container foot>
        @switch (step()) {
          @case ('passkey') {
            <button nxSubmit class="phone-only" type="button" busyLabel="Esperando tu passkey" [busy]="attempt.busy()" (click)="activate()">
              <nx-icon name="passkey" [size]="18" />
              Activar passkey
            </button>
          }
          @case ('renew') {
            <button nxSubmit class="phone-only" type="button" busyLabel="Guardando" [busy]="attempt.busy()" [disabled]="!canFinish()" (click)="finish()">Ya lo tengo guardado</button>
          }
          @case ('done') {
            <a class="button primary phone-only" [routerLink]="back().path">Ver configuración</a>
          }
        }
      </ng-container>
    </nx-page>
  `,
})
export class CodeChange {
  private readonly api = inject(Api);
  private readonly vault = inject(Vault);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly passkeyStore = inject(Passkeys);
  protected readonly attempt = new Attempt();
  protected readonly sealing = new Attempt();
  /** The component it was opened from, to go back there with the secrets open. */
  readonly id = input<string>();
  protected readonly restores = computed(() => !!this.id());

  protected readonly step = signal<Step>('code');
  protected readonly code = createCode();
  protected readonly passkeys = signal<Passkey[]>([]);
  protected readonly hidden = signal<HiddenSecret[]>([]);
  protected readonly encrypted = signal(0);
  protected readonly ready = signal<Rotated | undefined>(undefined);
  protected readonly order = signal<string | undefined>(undefined);
  private readonly contents = signal<VaultContents | undefined>(undefined);
  private identity = '';
  private written: ReadonlyMap<string, string> = new Map();
  private readonly keys = signal<Viewer>({ viewer: null, activation: null });

  protected readonly total = computed(() => {
    const contents = this.contents();
    return contents ? countSecrets(contents) : 0;
  });
  protected readonly canFinish = computed(() => !!this.ready() && !this.attempt.locked());
  protected readonly activated = computed(() =>
    this.passkeys().find(({ id }) => id === this.keys().activation?.passkeyId),
  );
  protected readonly heading = computed(() => {
    const step = this.step();
    if (step === 'passkey') return 'Activar tu passkey';
    if (step === 'renew') return 'Código nuevo';
    if (step === 'hidden') return 'Cambiar sin el código';
    return this.restores() ? 'Recuperar secretos' : 'Cambiar código';
  });
  protected readonly back = computed(
    (): BackLink =>
      this.restores()
        ? { path: `/components/${this.id()}/configuration`, label: 'Configuración' }
        : { path: '/account/recovery', label: 'Código de recuperación' },
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.passkeyStore.stopWaiting());
  }

  protected readonly accept = async (code: string) => {
    const { identity, recipient } = await openCode(code);
    const contents = await this.vault.readContents();
    if (contents === cancelled) return;
    if (contents.recipients.recovery !== recipient) throw new ApiProblem('invalidCode');
    this.identity = identity;
    this.contents.set(contents);
    const { viewer, keys } = await this.vault.read();
    if (!this.restores() && viewer && Object.keys(keys).length) {
      this.keys.set({ viewer, activation: null });
      this.renew(contents);
      return;
    }
    this.passkeys.set(await this.api.get<Passkey[]>('/account/passkeys'));
    this.step.set('passkey');
  };

  protected async startWithoutCode() {
    await this.attempt.run(async () => {
      const state = await this.vault.read();
      this.identity = await this.vault.open(state);
      const contents = await this.vault.readContents();
      if (contents === cancelled) return;
      this.contents.set(contents);
      this.keys.set({ viewer: state.viewer, activation: null });
      this.hidden.set(hiddenSecrets(contents));
      if (this.hidden().length) this.step.set('hidden');
      else this.renew(contents);
    }, 'GitHub');
  }

  protected write(written: ReadonlyMap<string, string>) {
    this.written = written;
    const contents = this.contents();
    if (contents) this.renew(contents);
  }

  protected async activate() {
    await this.attempt.run(async () => {
      if (!this.passkeys().length) {
        const passkey = await this.confirmation.guard(() => this.passkeyStore.create());
        if (passkey === cancelled) return;
        this.passkeys.set([passkey]);
      }
      this.keys.set(await this.vault.createViewer());
      const contents = this.contents();
      if (contents) this.renew(contents);
    });
  }

  protected async finish() {
    const rotated = this.ready();
    if (!rotated) return;
    const { activation } = this.keys();
    let saved = false;
    await this.attempt.run(async () => {
      try {
        saved = await this.vault.rotate(rotated, activation);
      } catch (error) {
        if (error instanceof ApiProblem && error.code === 'repositoryChanged') await this.reread();
        throw error;
      }
    }, 'GitHub');
    if (!saved) return;
    if (!this.restores()) {
      await this.router.navigateByUrl('/account/recovery', {
        state: { saved: true },
        replaceUrl: true,
      });
      return;
    }
    this.step.set('done');
    if (activation) {
      this.order.set(await this.vault.readSigner(activation.passkeyId).catch(() => undefined));
    }
  }

  private async reread() {
    const contents = await this.vault.readContents();
    if (contents === cancelled) return;
    this.contents.set(contents);
    this.renew(contents);
  }

  /** Works while the code is being kept, so that there is nothing to wait for afterwards. */
  private renew(contents: VaultContents) {
    this.step.set('renew');
    void this.encrypt(contents);
  }

  private async encrypt(contents: VaultContents) {
    this.ready.set(undefined);
    this.encrypted.set(0);
    await this.sealing.run(async () => {
      const { recipient: recovery } = await openCode(this.code);
      const { identity, written } = this;
      const { viewer } = this.keys();
      const rotated = await rotate(contents, { identity, recovery, viewer, written }, () =>
        this.encrypted.update((count) => count + 1),
      );
      this.ready.set(rotated);
    });
  }
}
