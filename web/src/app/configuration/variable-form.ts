import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import type { EnvironmentName } from '../projects/project-details';
import { Dialog } from '../ui/dialog';
import { EnvironmentTag } from '../ui/environment-tag';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { SubmitButton } from '../ui/submit-button';
import { Toggle } from '../ui/toggle';
import {
  type Change,
  type Configuration,
  configurationPath,
  isSecret,
  isSet,
  type VariableKind,
} from './configuration';
import { encryptSecret } from './sealing';

const NAME = /^[A-Z][A-Z0-9_]{0,99}$/;
const LONGEST = 32_000;

@Component({
  selector: 'nx-variable-form',
  imports: [Dialog, EnvironmentTag, Field, Icon, Note, RouterLink, Segments, SubmitButton, Toggle],
  template: `
    <nx-dialog [label]="title()" [filling]="true" (closed)="close()">
      <form (submit)="$event.preventDefault(); save()">
        <header class="dialog-header">
          <button class="icon-button phone-only" type="button" aria-label="Volver" (click)="close()">
            <nx-icon name="back" [size]="22" />
          </button>
          <h2>{{ title() }}</h2>
        </header>
        <p class="place">
          <nx-environment-tag [name]="environment()" />
          <span class="muted">{{ place() }}</span>
        </p>
        @if (attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        @if (variable()) {
          <strong class="mono variable-name">{{ variable()?.name }}</strong>
        } @else {
          <nx-field
            label="Nombre"
            [mono]="true"
            [focused]="true"
            [maxLength]="100"
            [(value)]="typedName"
            [error]="nameError()"
            [disabled]="attempt.busy()"
          />
        }
        @if (!isChange()) {
          <nx-segments
            titled
            label="Tipo"
            [options]="kinds"
            [(value)]="kind"
            [disabled]="attempt.busy() || !!rules()"
          />
        }
        <div class="titled">
          <label class="label" for="variable-value">{{ isChange() ? 'Valor nuevo' : 'Valor' }}</label>
          <textarea
            id="variable-value"
            class="input area mono"
            rows="3"
            autocomplete="off"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
            [attr.autofocus]="variable() ? '' : null"
            [value]="value()"
            [disabled]="attempt.busy()"
            [attr.aria-invalid]="valueError() ? true : null"
            [attr.aria-describedby]="valueError() ? 'variable-value-error' : null"
            (input)="value.set($any($event.target).value)"
          ></textarea>
          <span id="variable-value-error" class="field-error" role="alert" [hidden]="!valueError()">{{
            valueError()
          }}</span>
        </div>
        @if (kind() === 'secret' && !isChange()) {
          <div class="card toggle-card">
            <nx-toggle
              label="Ver después en Nexus"
              [checked]="visible()"
              [disabled]="attempt.busy() || !!rules()?.hidden"
              (checkedChange)="wanted.set($event)"
            />
          </div>
        }
        @if (lacksCode()) {
          <nx-note kind="wait" icon="warning">
            Falta el código de recuperación
            <a action class="button primary" routerLink="/account/recovery">
              <nx-icon name="key" [size]="18" />
              Crear código
            </a>
          </nx-note>
        }
        <div class="dialog-foot">
          @if (isChange()) {
            <button class="button ghost danger-text" type="button" [disabled]="attempt.busy()" (click)="remove()">
              <nx-icon name="trash" [size]="18" />
              Borrar
            </button>
          }
          <span class="wide-only filler"></span>
          <button class="button wide-only" type="button" [disabled]="attempt.busy()" (click)="close()">
            Cancelar
          </button>
          <button nxSubmit busyLabel="Guardando" [busy]="attempt.busy()" [disabled]="attempt.locked() || lacksCode()">
            Guardar
          </button>
        </div>
      </form>
    </nx-dialog>
  `,
})
export class VariableForm {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  protected readonly attempt = new Attempt();
  readonly componentId = input.required<string>();
  readonly environment = input.required<EnvironmentName>();
  readonly place = input.required<string>();
  readonly configuration = input.required<Configuration>();
  /** The one to change. Without it, a new one is added. */
  readonly name = input<string>();
  readonly saved = output<void>();
  readonly closed = output<void>();

  protected readonly kinds = [
    { value: 'value', label: 'Configuración' },
    { value: 'secret', label: 'Secreto' },
  ] as const;
  protected readonly typedName = signal('');
  private readonly tried = signal(false);

  protected readonly variable = computed(() => this.find(this.name()));
  protected readonly isChange = computed(() => {
    const variable = this.variable();
    return !!variable && isSet(variable);
  });
  private readonly finalName = computed(
    () => this.variable()?.name ?? this.typedName().trim().toUpperCase(),
  );
  protected readonly rules = computed(() => this.find(this.finalName())?.rules);
  protected readonly kind = linkedSignal<VariableKind>(() => {
    const variable = this.variable();
    if (variable && isSet(variable)) return isSecret(variable) ? 'secret' : 'value';
    return this.rules()?.secret ? 'secret' : 'value';
  });
  protected readonly value = linkedSignal(() => this.variable()?.value ?? '');
  protected readonly wanted = signal(true);
  protected readonly visible = computed(() =>
    this.isChange() ? !this.variable()?.hidden : this.wanted() && !this.rules()?.hidden,
  );
  protected readonly title = computed(() => {
    if (!this.isChange()) return 'Añadir variable';
    return this.kind() === 'secret' ? 'Cambiar secreto' : 'Cambiar variable';
  });

  protected readonly lacksCode = computed(
    () => this.kind() === 'secret' && !this.configuration().recipients.recovery,
  );

  protected readonly nameError = computed(() => {
    if (!this.tried() || this.variable()) return undefined;
    const name = this.finalName();
    if (!name) return 'Escribe un nombre';
    if (!NAME.test(name)) return 'Solo letras, números y _';
    const found = this.find(name);
    return found && isSet(found) ? 'Ya existe' : undefined;
  });
  protected readonly valueError = computed(() => {
    if (!this.tried()) return undefined;
    if (!this.value()) return 'Escribe un valor';
    if (this.kind() === 'value' && /[\r\n]/.test(this.value())) return 'Solo una línea';
    return this.value().length > LONGEST ? 'Demasiado largo' : undefined;
  });

  protected close() {
    if (!this.attempt.busy()) this.closed.emit();
  }

  protected async save() {
    this.tried.set(true);
    if (this.nameError() || this.valueError()) return;
    await this.send(async () => {
      if (this.kind() === 'value') return { kind: 'value', value: this.value() };
      const hidden = !this.visible();
      const { recipients } = this.configuration();
      return {
        kind: 'secret',
        value: await encryptSecret(this.value(), recipients, hidden),
        hidden,
      };
    });
  }

  protected async remove() {
    await this.send(async () => ({ kind: 'removed' }));
  }

  private async send(prepare: () => Promise<Change>) {
    let outcome: unknown = cancelled;
    const done = await this.attempt.run(async () => {
      const changes = { [this.finalName()]: await prepare() };
      const path = `${configurationPath(this.componentId(), this.environment())}/changes`;
      outcome = await this.confirmation.guard(() => this.api.put(path, { changes }));
    }, 'GitHub');
    if (done && outcome !== cancelled) this.saved.emit();
  }

  private find(name?: string) {
    return this.configuration().variables.find((variable) => variable.name === name);
  }
}
