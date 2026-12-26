import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { Toggle } from '../ui/toggle';
import {
  BOT_API,
  backToMessages,
  createChange,
  exampleOf,
  MAX_TEXT,
  type Messages,
  type TextName,
  textNames,
  unknownMention,
} from './bot';
import { ChatPreview } from './chat-preview';
import { TextBox } from './text-box';

@Component({
  imports: [ChatPreview, LoadError, Note, Page, SubmitButton, TextBox, Toggle],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page [heading]="heading()" [back]="back" [task]="true">
        <div class="bot-page">
          @if (stored.value(); as current) {
            @if (change.problem()) {
              <nx-note kind="bad">{{ problemText() }}</nx-note>
            }
            <div class="card roomy">
              <nx-toggle label="Responder" [(checked)]="enabled" [disabled]="busy()" />
              <nx-text-box
                label="Texto"
                [maxLength]="maxText"
                [rows]="4"
                [fields]="current.text.fields"
                [(value)]="text"
                [error]="mistake()"
                [disabled]="busy()"
              />
              <div class="actions wide-only">
                <button nxSubmit busyLabel="Guardando" [busy]="busy()" [disabled]="!ready()">
                  Guardar
                </button>
                @if (current.text.original) {
                  <button class="button ghost" type="button" [disabled]="busy()" (click)="restore()">
                    Restaurar
                  </button>
                }
              </div>
            </div>
            @if (enabled() && text().trim() && !mistake()) {
              <nx-chat-preview [question]="question()" [answer]="answer()" />
            }
            @if (current.text.original) {
              <button
                class="button ghost phone-only"
                type="button"
                [disabled]="busy()"
                (click)="restore()"
              >
                Restaurar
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
            [busy]="busy()"
            [disabled]="!ready()"
          >
            Guardar
          </button>
        }
      </nx-page>
    </form>
  `,
})
export class MessagePage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  readonly name = input.required<TextName>();
  protected readonly back = backToMessages;
  protected readonly maxText = MAX_TEXT;
  protected readonly change = createChange();
  protected readonly stored = createLoader(async () => {
    const { username, texts } = await this.api.get<Messages>(`${BOT_API}/messages`);
    const text = texts.find(({ name }) => name === this.name());
    if (!text) throw new ApiProblem('notFound');
    return { username, text };
  });
  protected readonly text = linkedSignal(() => this.stored.value()?.text.text ?? '');
  protected readonly enabled = linkedSignal(() => this.stored.value()?.text.enabled ?? false);
  protected readonly heading = computed(() => textNames[this.name()] ?? 'Mensaje');
  protected readonly question = computed(() =>
    ['welcome', 'connected', 'expired'].includes(this.name()) ? '/start' : 'Hola',
  );
  protected readonly mistake = computed(() =>
    unknownMention(this.text(), this.stored.value()?.text.fields ?? []),
  );
  protected readonly answer = computed(() =>
    exampleOf(this.text(), this.stored.value()?.username ?? ''),
  );
  protected readonly ready = computed(
    () => !this.mistake() && (!this.enabled() || !!this.text().trim()),
  );
  protected readonly busy = computed(() => !!this.change.busy());
  protected readonly problemText = computed(() => problemText(this.change.problem()));

  protected restore() {
    this.text.set(this.stored.value()?.text.original ?? '');
  }

  protected async save() {
    if (!this.ready()) return;
    const saved = await this.change.run('save', () =>
      this.api.put(`${BOT_API}/messages/${this.name()}`, {
        text: this.text(),
        enabled: this.enabled(),
      }),
    );
    if (!saved) return;
    this.toasts.show('Mensaje guardado');
    await this.router.navigateByUrl(backToMessages.path);
  }
}
