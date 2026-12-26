import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import {
  BOT_API,
  backToMessages,
  createChange,
  exampleOf,
  MAX_TEXT,
  type Messages,
  replyFields,
  unknownMention,
} from './bot';
import { ChatPreview } from './chat-preview';
import { TextBox } from './text-box';

@Component({
  imports: [ChatPreview, Dialog, Field, Icon, LoadError, Note, Page, SubmitButton, TextBox],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page [heading]="heading()" [back]="back" [task]="true">
        <div class="bot-page">
          @if (stored.value()) {
            @if (change.problem() && !taken()) {
              <nx-note kind="bad">{{ problemText() }}</nx-note>
            }
            <div class="card roomy">
              <nx-field
                label="Comando"
                [mono]="true"
                [maxLength]="33"
                [value]="typed()"
                (valueChange)="typed.set($event); change.problem.set(undefined)"
                [error]="commandMistake()"
                [disabled]="busy()"
              />
              <nx-text-box
                label="Texto del menú"
                [maxLength]="256"
                [(value)]="description"
                [disabled]="busy()"
              />
              <nx-text-box
                label="Respuesta"
                [maxLength]="maxText"
                [rows]="3"
                [fields]="fields"
                [(value)]="text"
                [error]="mistake()"
                [disabled]="busy()"
              />
              <div class="actions wide-only">
                <button
                  nxSubmit
                  busyLabel="Guardando"
                  [busy]="change.busy() === 'save'"
                  [disabled]="!ready() || busy()"
                >
                  Guardar
                </button>
                @if (command()) {
                  <button class="button ghost" type="button" [disabled]="busy()" (click)="asking.set(true)">
                    Quitar respuesta
                  </button>
                }
              </div>
            </div>
            @if (ready()) {
              <nx-chat-preview [question]="'/' + name()" [answer]="answer()" />
            }
            @if (command()) {
              <button
                class="button ghost phone-only"
                type="button"
                [disabled]="busy()"
                (click)="asking.set(true)"
              >
                Quitar respuesta
              </button>
            }
          } @else if (stored.failure()) {
            <nx-load-error (retry)="stored.load()" />
          } @else {
            <span class="skeleton block" aria-busy="true"></span>
          }
        </div>
        @if (stored.value()) {
          <button
            foot
            class="phone-only"
            nxSubmit
            busyLabel="Guardando"
            [busy]="change.busy() === 'save'"
            [disabled]="!ready() || busy()"
          >
            Guardar
          </button>
        }
      </nx-page>
    </form>
    @if (asking()) {
      <nx-dialog label="Quitar la respuesta" (closed)="asking.set(false)">
        <h2>¿Quitar /{{ command() }}?</h2>
        <p class="muted">Desaparecerá también del menú del bot.</p>
        <div class="actions">
          <button class="button" type="button" [disabled]="busy()" (click)="asking.set(false)">
            Cancelar
          </button>
          <button class="button danger grow" type="button" [disabled]="busy()" (click)="remove()">
            @if (change.busy() === 'remove') {
              <nx-icon name="spinner" [size]="18" />
            }
            Quitar respuesta
          </button>
        </div>
      </nx-dialog>
    }
  `,
})
export class ReplyPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  /** Without one it is new. */
  readonly command = input<string>();
  protected readonly back = backToMessages;
  protected readonly maxText = MAX_TEXT;
  protected readonly fields = replyFields;
  protected readonly asking = signal(false);
  protected readonly change = createChange<'save' | 'remove'>();
  protected readonly stored = createLoader(async () => {
    const { username, replies } = await this.api.get<Messages>(`${BOT_API}/messages`);
    const command = this.command();
    const reply = replies.find((one) => one.command === command);
    if (command && !reply) throw new ApiProblem('notFound');
    return { username, replies, reply };
  });
  private readonly reply = computed(() => this.stored.value()?.reply);
  protected readonly typed = linkedSignal(() => `/${this.reply()?.command ?? ''}`);
  protected readonly description = linkedSignal(() => this.reply()?.description ?? '');
  protected readonly text = linkedSignal(() => this.reply()?.text ?? '');
  protected readonly name = computed(() => this.typed().trim().replace(/^\//, '').toLowerCase());
  protected readonly heading = computed(() =>
    this.command() ? `/${this.command()}` : 'Añadir respuesta',
  );
  protected readonly taken = computed(() => {
    const problem = this.change.problem();
    const refused = problem instanceof ApiProblem && problem.code === 'nameTaken';
    const name = this.name();
    const repeated =
      name !== this.command() &&
      (name === 'start' || this.stored.value()?.replies.some(({ command }) => command === name));
    return refused || !!repeated;
  });
  protected readonly commandMistake = computed(() => {
    const name = this.name();
    if (this.taken()) return `/${name} ya existe`;
    return name && !/^[a-z0-9_]{1,32}$/.test(name)
      ? 'Solo letras sin tilde, números y _'
      : undefined;
  });
  protected readonly mistake = computed(() => unknownMention(this.text(), replyFields));
  protected readonly answer = computed(() =>
    exampleOf(this.text(), this.stored.value()?.username ?? ''),
  );
  protected readonly ready = computed(
    () =>
      !!this.name() &&
      !!this.description().trim() &&
      !!this.text().trim() &&
      !this.commandMistake() &&
      !this.mistake(),
  );
  protected readonly busy = computed(() => !!this.change.busy());
  protected readonly problemText = computed(() => problemText(this.change.problem(), 'Telegram'));

  protected async save() {
    if (!this.ready()) return;
    const reply = { command: this.name(), description: this.description(), text: this.text() };
    const command = this.command();
    const saved = await this.change.run('save', () =>
      command
        ? this.api.put(`${BOT_API}/replies/${command}`, reply)
        : this.api.post(`${BOT_API}/replies`, reply),
    );
    if (saved) await this.leave('Mensaje guardado');
  }

  protected async remove() {
    const removed = await this.change.run('remove', () =>
      this.api.delete(`${BOT_API}/replies/${this.command()}`),
    );
    this.asking.set(false);
    if (removed) await this.leave('Respuesta quitada');
  }

  private leave(message: string) {
    this.toasts.show(message);
    return this.router.navigateByUrl(backToMessages.path);
  }
}
