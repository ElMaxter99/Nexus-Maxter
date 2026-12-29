import { Component, computed, input, output, signal } from '@angular/core';
import { environmentNames } from '../configuration/configuration';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import type { HiddenSecret } from './rotation';

/** Nobody can open these without the code, so they have to be typed again. */
@Component({
  selector: 'nx-written-secrets',
  imports: [Badge, Dialog, EnvironmentTag, Icon, Note],
  template: `
    <nx-note kind="wait" icon="warning">
      Vuelve a escribir {{ secrets().length }} {{ secrets().length === 1 ? 'oculto' : 'ocultos' }}
    </nx-note>
    <ul class="list">
      @for (secret of rows(); track secret.id) {
        <li class="row">
          @if (secret.environment; as environment) {
            <nx-environment-tag [name]="environment" />
          }
          <span class="lines">
            <strong class="mono variable-name">{{ secret.name }}</strong>
            <span class="label-sub">{{ secret.place }}</span>
          </span>
          @if (written().has(secret.id)) {
            <nx-badge kind="ok">Escrito</nx-badge>
          } @else {
            <button class="button" type="button" [attr.aria-label]="'Escribir ' + secret.name" (click)="ask(secret)">Escribir</button>
          }
        </li>
      }
    </ul>
    <div class="actions">
      <button class="button primary" type="button" [disabled]="written().size < secrets().length" (click)="finished.emit(written())">
        <nx-icon name="key" [size]="18" />
        Crear código nuevo
      </button>
    </div>
    @if (asking(); as secret) {
      <nx-dialog [label]="'Escribir ' + secret.name" (closed)="asking.set(undefined)">
        <form (submit)="$event.preventDefault(); keep(secret)">
          <h2 class="mono variable-name">{{ secret.name }}</h2>
          <div class="titled">
            <label class="label" for="written-secret">Valor</label>
            <textarea
              id="written-secret"
              class="input area mono"
              rows="3"
              autofocus
              autocomplete="off"
              autocapitalize="none"
              autocorrect="off"
              spellcheck="false"
              maxlength="32000"
              [value]="value()"
              (input)="value.set($any($event.target).value)"
            ></textarea>
          </div>
          <div class="actions">
            <button class="button" type="button" (click)="asking.set(undefined)">Cancelar</button>
            <button class="button primary grow" type="submit" [disabled]="!value()">Guardar</button>
          </div>
        </form>
      </nx-dialog>
    }
  `,
})
export class WrittenSecrets {
  readonly secrets = input.required<HiddenSecret[]>();
  readonly finished = output<ReadonlyMap<string, string>>();
  protected readonly written = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly asking = signal<HiddenSecret | undefined>(undefined);
  protected readonly value = signal('');
  protected readonly rows = computed(() =>
    this.secrets().map((secret) => {
      const parts = secret.path.split('/');
      const environment = environmentNames.find((name) => name === parts.at(-1));
      return { ...secret, environment, place: parts.slice(0, 2).join(' · ') };
    }),
  );

  protected ask(secret: HiddenSecret) {
    this.value.set('');
    this.asking.set(secret);
  }

  protected keep({ id }: HiddenSecret) {
    if (!this.value()) return;
    this.written.update((written) => new Map(written).set(id, this.value()));
    this.value.set('');
    this.asking.set(undefined);
  }
}
