import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  Injector,
  inject,
  input,
  linkedSignal,
  signal,
  viewChildren,
} from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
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
  type Messages,
  type PhraseKind,
  phraseKinds,
  unknownMention,
} from './bot';
import { TextBox } from './text-box';

const MAX_PHRASES = 10;

type Example = { title: string; rows: [string, string][]; button: string };

const examples: Record<PhraseKind, Example> = {
  success: {
    title: 'PRO · Tienda-API está en PRO',
    rows: [
      ['Versión', 'v1.31.0'],
      ['Antes', 'v1.30.2'],
    ],
    button: 'Ver el despliegue',
  },
  failure: {
    title: 'PRO · Ha fallado Tienda-API',
    rows: [
      ['Versión', 'v1.31.0'],
      ['Etapa', 'Desplegar en PRO'],
      ['Activa', 'v1.30.2'],
    ],
    button: 'Ver el fallo',
  },
  approval: {
    title: 'PRO · Tienda-API espera tu aprobación',
    rows: [
      ['Versión', 'v1.31.0'],
      ['Ahora', 'v1.30.2'],
    ],
    button: 'Revisar',
  },
};

@Component({
  imports: [Icon, LoadError, Note, Page, SubmitButton, TextBox],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page [heading]="heading()" [back]="back" [task]="true">
        <div class="bot-page">
          @if (stored.value(); as current) {
            @if (change.problem()) {
              <nx-note kind="bad">{{ problemText() }}</nx-note>
            }
            <div class="card roomy">
              @for (phrase of phrases(); track $index) {
                <div class="phrase">
                  <nx-text-box
                    [label]="'Muletilla ' + ($index + 1)"
                    [maxLength]="120"
                    [rows]="2"
                    [value]="phrase"
                    (valueChange)="write($index, $event)"
                    [error]="mistakes()[$index]"
                    [disabled]="busy()"
                    (focusin)="focused.set($index)"
                  />
                  <button
                    class="icon-button"
                    type="button"
                    [attr.aria-label]="'Quitar muletilla ' + ($index + 1)"
                    [disabled]="busy()"
                    (click)="remove($index)"
                  >
                    <nx-icon name="close" [size]="18" [weight]="2" />
                  </button>
                </div>
              } @empty {
                <div class="no-phrases">
                  <span class="tile"><nx-icon name="chat" [size]="22" /></span>
                  <span class="label-main">Sin muletillas</span>
                </div>
              }
              @if (phrases().length) {
                <div class="mentions" role="group" aria-label="Insertar dato">
                  @for (field of current.fields; track field) {
                    <button
                      class="mention mono"
                      type="button"
                      [disabled]="busy()"
                      (click)="insert('{' + field + '}')"
                    >
                      {{ '{' + field + '}' }}
                    </button>
                  }
                </div>
              }
              @if (phrases().length < maxPhrases) {
                <button
                  class="button add-phrase"
                  type="button"
                  [class.centered]="!phrases().length"
                  [disabled]="busy()"
                  (click)="add()"
                >
                  <nx-icon name="plus" [size]="18" />
                  Añadir muletilla
                </button>
              }
              <div class="actions wide-only">
                <button nxSubmit busyLabel="Guardando" [busy]="busy()" [disabled]="!ready()">
                  Guardar
                </button>
              </div>
            </div>
            @if (!mistaken()) {
              <section class="bot-group">
                <div class="sheet-head preview-head">
                  <h2>Vista previa</h2>
                  @if (written().length > 1) {
                    <button class="button ghost" type="button" (click)="turn.set(turn() + 1)">
                      Ver otra
                    </button>
                  }
                </div>
                <div class="chat-preview">
                  <div class="alert-preview">
                    <div class="bubble">
                      <strong>{{ example().title }}</strong>
                      @for (row of example().rows; track row[0]) {
                        <span>{{ row[0] }}: {{ row[1] }}</span>
                      }
                      @if (shown(); as text) {
                        <em>{{ text }}</em>
                      }
                    </div>
                    <span class="bubble-button">{{ example().button }}</span>
                  </div>
                </div>
              </section>
            }
          } @else if (stored.failure()) {
            <nx-load-error
              text="No se han podido cargar las muletillas"
              (retry)="stored.load()"
            />
          } @else {
            <div class="card roomy" aria-busy="true">
              @for (row of [1, 2, 3]; track row) {
                <span class="skeleton text short"></span>
                <span class="skeleton control"></span>
              }
            </div>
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
export class PhrasesPage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly injector = inject(Injector);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly boxes = viewChildren(TextBox);
  readonly kind = input.required<PhraseKind>();
  protected readonly back = backToMessages;
  protected readonly maxPhrases = MAX_PHRASES;
  protected readonly change = createChange();
  protected readonly stored = createLoader(async () => {
    const { phrases } = await this.api.get<Messages>(`${BOT_API}/messages`);
    const found = phrases.find(({ kind }) => kind === this.kind());
    if (!found) throw new ApiProblem('notFound');
    return found;
  });
  protected readonly phrases = linkedSignal((): string[] => {
    const stored = this.stored.value();
    return stored?.phrases ?? stored?.suggested ?? [];
  });
  protected readonly focused = signal(0);
  protected readonly turn = signal(0);
  protected readonly heading = computed(() => phraseKinds[this.kind()] ?? 'Muletillas');
  protected readonly example = computed(() => examples[this.kind()]);
  protected readonly written = computed(() =>
    this.phrases()
      .map((phrase) => phrase.trim())
      .filter(Boolean),
  );
  protected readonly mistakes = computed(() =>
    this.phrases().map((phrase) => unknownMention(phrase, this.stored.value()?.fields ?? [])),
  );
  protected readonly mistaken = computed(() => this.mistakes().some(Boolean));
  protected readonly shown = computed(() => {
    const written = this.written();
    const phrase = written[this.turn() % written.length];
    return phrase && exampleOf(phrase, '');
  });
  protected readonly ready = computed(() => {
    const stored = this.stored.value();
    const before = stored?.phrases ?? stored?.suggested ?? [];
    return !this.mistaken() && (this.written().length > 0 || before.length > 0);
  });
  protected readonly busy = computed(() => !!this.change.busy());
  protected readonly problemText = computed(() => problemText(this.change.problem()));

  protected write(index: number, text: string) {
    this.phrases.update((phrases) => phrases.with(index, text.replace(/\s*\n\s*/g, ' ')));
  }

  protected add() {
    this.phrases.update((phrases) => [...phrases, '']);
    this.focus(this.phrases().length - 1);
  }

  protected remove(index: number) {
    this.phrases.update((phrases) => phrases.toSpliced(index, 1));
    this.focus(Math.min(index, this.phrases().length - 1));
  }

  protected insert(mention: string) {
    this.boxes()[Math.min(this.focused(), this.phrases().length - 1)]?.insert(mention);
  }

  protected async save() {
    const stored = this.stored.value();
    if (!stored || !this.ready()) return;
    const phrases = this.written();
    const saved = await this.change.run('save', () =>
      this.api.put(`${BOT_API}/phrases/${this.kind()}`, { phrases }),
    );
    if (!saved) return;
    this.stored.set({ ...stored, phrases });
    this.toasts.show('Muletillas guardadas');
  }

  private focus(index: number) {
    this.focused.set(Math.max(index, 0));
    afterNextRender(
      () => {
        const field = this.element.nativeElement.querySelectorAll('textarea')[index];
        const target = field ?? this.element.nativeElement.querySelector('.add-phrase');
        (target as HTMLElement | null)?.focus();
      },
      { injector: this.injector },
    );
  }
}
