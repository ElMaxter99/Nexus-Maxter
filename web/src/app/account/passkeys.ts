import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { type Passkey, Passkeys } from '../core/passkeys';
import { SessionStore } from '../core/session';
import { onDay, problemText, relativeDay, relativeTime } from '../core/text';
import { groupPage } from '../settings/groups';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { placesText } from '../vault/hideouts';
import { isStale } from '../vault/recovery-page';
import { Vault } from '../vault/vault';

const icons = { phone: 'phone', computer: 'laptop', key: 'usb' } as const;

type Naming = { passkey: Passkey; created: boolean };
type Notice = { kind: 'ok' | 'bad' | 'wait'; text: string; retry?: boolean };

@Component({
  imports: [Badge, RouterLink, Dialog, Field, Icon, LoadError, Note, Page, SubmitButton],
  template: `
    <nx-page heading="Passkeys" [back]="back">
      @if (offersAdding()) {
        <button
          action
          class="button primary wide-only"
          type="button"
          [disabled]="adding() || !list.value()"
          [attr.aria-busy]="adding() || null"
          (click)="add()"
        >
          <nx-icon [name]="addIcon()" [size]="18" />
          {{ addLabel() }}
        </button>
      }
      @if (offersAdding()) {
        <button
          foot
          class="button primary phone-only"
          type="button"
          [disabled]="adding() || !list.value()"
          [attr.aria-busy]="adding() || null"
          (click)="add()"
        >
          <nx-icon [name]="addIcon()" [size]="18" />
          {{ addLabel() }}
        </button>
      }
      @if (notice(); as notice) {
        <nx-note [kind]="notice.kind" [icon]="notice.kind === 'wait' ? 'warning' : undefined">
          {{ notice.text }}
        </nx-note>
      }
      @if (list.value(); as saved) {
        @if (saved.length) {
          <ul class="list">
            @for (passkey of saved; track passkey.id) {
              <li class="row">
                <span class="tile"><nx-icon [name]="icons[passkey.kind]" [size]="19" /></span>
                <span class="lines">
                  <span class="label-main">{{ passkey.name }}</span>
                  <span class="label-sub">{{ describe(passkey) }}</span>
                </span>
                <span class="row-actions">
                  <button
                    class="icon-button"
                    type="button"
                    [attr.aria-label]="'Cambiar nombre de ' + passkey.name"
                    [disabled]="removing() === passkey.id"
                    (click)="rename({ passkey, created: false })"
                  >
                    <nx-icon name="edit" />
                  </button>
                  <button
                    class="icon-button"
                    type="button"
                    [attr.aria-label]="'Borrar ' + passkey.name"
                    [disabled]="removing() === passkey.id"
                    (click)="asking.set(passkey)"
                  >
                    <nx-icon [name]="removing() === passkey.id ? 'spinner' : 'trash'" />
                  </button>
                </span>
              </li>
            }
          </ul>
        } @else {
          <div class="empty">
            <span class="emblem accent"><nx-icon name="passkey" [size]="32" /></span>
            <h2>Sin passkeys</h2>
            @if (passkeys.supported) {
              <button
                class="button primary"
                type="button"
                [disabled]="adding()"
                [attr.aria-busy]="adding() || null"
                (click)="add()"
              >
                <nx-icon [name]="addIcon()" [size]="18" />
                {{ addLabel() }}
              </button>
            }
          </div>
        }
        @if (opens.value(); as vault) {
          <section class="column" aria-label="Ver secretos">
            <h2>Ver secretos</h2>
            <ul class="list">
              @if (vault.recovery) {
                @for (passkey of saved; track passkey.id) {
                  <li class="row">
                    <span class="lines label-main">{{ passkey.name }}</span>
                    @if (vault.keys[passkey.id]) {
                      <nx-badge kind="ok">Activada</nx-badge>
                    } @else {
                      <button
                        class="button"
                        type="button"
                        [attr.aria-label]="'Activar ' + passkey.name"
                        [attr.aria-busy]="activating() === passkey.id || null"
                        [disabled]="!!activating()"
                        (click)="activate(passkey)"
                      >
                        @if (activating() === passkey.id) {
                          <nx-icon name="spinner" [size]="18" />
                        }
                        Activar
                      </button>
                    }
                  </li>
                }
              }
              <li>
                <a class="row" routerLink="/account/recovery">
                  <span class="lines">
                    <span class="label-main">Código de recuperación</span>
                    @if (vault.recovery?.places?.length) {
                      <span class="label-sub">{{ placesText(vault.recovery!.places) }}</span>
                    }
                  </span>
                  @if (vault.recovery; as recovery) {
                    @if (isStale(recovery)) {
                      <nx-badge kind="wait">Sin comprobar</nx-badge>
                    } @else {
                      <nx-badge kind="ok">Comprobado</nx-badge>
                    }
                  } @else {
                    <nx-badge kind="off" icon="key">Sin crear</nx-badge>
                  }
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              </li>
            </ul>
          </section>
        }
      } @else if (list.failure()) {
        <nx-load-error text="No se han podido cargar" (retry)="list.load()" />
      } @else {
        <ul class="list" aria-busy="true">
          @for (row of [1, 2]; track row) {
            <li class="row">
              <span class="skeleton tile"></span>
              <span class="lines stack tight">
                <span class="skeleton text"></span>
                <span class="skeleton text short"></span>
              </span>
            </li>
          }
        </ul>
      }
    </nx-page>
    @if (naming(); as naming) {
      <nx-dialog
        [label]="naming.created ? 'Passkey creada' : 'Cambiar nombre'"
        (closed)="finishNaming()"
      >
        <h2>{{ naming.created ? 'Passkey creada' : 'Cambiar nombre' }}</h2>
        <form (submit)="$event.preventDefault(); saveName()">
          @if (attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <nx-field
            label="Nombre"
            [focused]="true"
            [maxLength]="40"
            [(value)]="name"
            [disabled]="attempt.busy()"
          />
          <div class="actions">
            @if (!naming.created) {
              <button class="button" type="button" (click)="finishNaming()">Cancelar</button>
            }
            <button
              nxSubmit
              class="grow"
              busyLabel="Guardando"
              [busy]="attempt.busy()"
              [disabled]="!name().trim()"
            >
              Guardar
            </button>
          </div>
        </form>
      </nx-dialog>
    }
    @if (asking(); as passkey) {
      <nx-dialog [label]="'Borrar ' + passkey.name" (closed)="asking.set(null)">
        <h2>¿Borrar {{ passkey.name }}?</h2>
        <div class="actions">
          <button class="button" type="button" (click)="asking.set(null)">Cancelar</button>
          <button class="button danger grow" type="button" (click)="remove(passkey)">
            <nx-icon name="trash" [size]="18" />
            Borrar passkey
          </button>
        </div>
      </nx-dialog>
    }
  `,
})
export class PasskeysPage {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly session = inject(SessionStore);
  private readonly vault = inject(Vault);
  private readonly router = inject(Router);
  protected readonly passkeys = inject(Passkeys);
  protected readonly back = groupPage('security');
  protected readonly icons = icons;
  protected readonly attempt = new Attempt();
  protected readonly list = createLoader(() => this.api.get<Passkey[]>('/account/passkeys'));
  /** Only those with projects have secrets to open. */
  protected readonly opens = createLoader(async () =>
    this.session.current()?.user.role === 'user' ? this.vault.read() : null,
  );
  protected readonly activating = signal<string | null>(null);
  protected readonly placesText = placesText;
  protected readonly isStale = isStale;
  protected readonly notice = signal<Notice | null>(null);
  protected readonly adding = signal(false);
  protected readonly removing = signal<string | null>(null);
  protected readonly asking = signal<Passkey | null>(null);
  protected readonly naming = signal<Naming | null>(null);
  protected readonly name = signal('');

  protected readonly offersAdding = computed(
    () => this.passkeys.supported && !this.list.failure() && this.list.value()?.length !== 0,
  );

  protected addIcon() {
    if (this.adding()) return 'spinner';
    return this.notice()?.retry ? 'retry' : 'plus';
  }

  protected addLabel() {
    if (this.adding()) return 'Esperando al dispositivo';
    return this.notice()?.retry ? 'Volver a intentarlo' : 'Añadir passkey';
  }

  protected describe({ createdAt, lastUsedAt }: Passkey) {
    if (!lastUsedAt) return `Creada ${onDay(createdAt)}`;
    const day = relativeDay(lastUsedAt);
    return `Usada ${day === 'hoy' ? relativeTime(lastUsedAt) : onDay(lastUsedAt)}`;
  }

  protected async add() {
    this.notice.set(null);
    this.adding.set(true);
    try {
      const passkey = await this.confirmation.guard(() => this.passkeys.create());
      if (passkey === cancelled) return;
      this.list.set([passkey, ...(this.list.value() ?? [])]);
      this.rename({ passkey, created: true });
    } catch (error) {
      this.notice.set(creationNotice(error));
    } finally {
      this.adding.set(false);
    }
  }

  protected async activate(passkey: Passkey) {
    const vault = this.opens.value();
    if (!vault) return;
    // Without another passkey that opens them, only the code can.
    if (Object.keys(vault.keys).length === 0) {
      await this.router.navigateByUrl('/account/recovery/change');
      return;
    }
    this.notice.set(null);
    this.activating.set(passkey.id);
    try {
      if (!(await this.vault.activateOther(vault, passkey.id))) return;
      await this.opens.load();
      this.notice.set({ kind: 'ok', text: `${passkey.name} activada` });
    } catch (error) {
      this.notice.set({ kind: 'bad', text: problemText(error) });
    } finally {
      this.activating.set(null);
    }
  }

  protected rename(naming: Naming) {
    this.attempt.clear();
    this.name.set(naming.passkey.name);
    this.naming.set(naming);
  }

  protected async saveName() {
    const naming = this.naming();
    const name = this.name().trim();
    if (!naming || !name) return;
    const { passkey } = naming;
    const saved =
      name === passkey.name ||
      (await this.attempt.run(() => this.api.put(`/account/passkeys/${passkey.id}`, { name })));
    if (!saved) return;
    const renamed = { ...passkey, name };
    this.list.set(
      (this.list.value() ?? []).map((other) => (other.id === passkey.id ? renamed : other)),
    );
    this.naming.set({ ...naming, passkey: renamed });
    this.finishNaming();
  }

  protected finishNaming() {
    const naming = this.naming();
    if (naming?.created) this.notice.set({ kind: 'ok', text: `${naming.passkey.name} añadida` });
    this.naming.set(null);
  }

  protected async remove(passkey: Passkey) {
    this.asking.set(null);
    this.notice.set(null);
    this.removing.set(passkey.id);
    try {
      const result = await this.confirmation.guard(() =>
        this.api.delete(`/account/passkeys/${passkey.id}`),
      );
      if (result === cancelled) return;
      this.list.set((this.list.value() ?? []).filter(({ id }) => id !== passkey.id));
      this.notice.set({ kind: 'ok', text: `${passkey.name} borrada` });
    } catch (error) {
      this.notice.set({ kind: 'bad', text: problemText(error) });
    } finally {
      this.removing.set(null);
    }
  }
}

function creationNotice(error: unknown): Notice {
  if (error instanceof ApiProblem && ['passkeyRepeated', 'alreadyDone'].includes(error.code)) {
    return { kind: 'wait', text: 'Este dispositivo ya tiene una passkey' };
  }
  return { kind: 'bad', text: 'No se ha creado la passkey', retry: true };
}
