import { Component, computed, inject, signal } from '@angular/core';
import { Api } from '../core/api';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { Toggle } from '../ui/toggle';
import { BOT_API, backToBot, createChange } from './bot';

type Counts = { messagesPerMinute: number; warnings: number; mutes: number };
type Choices = {
  firstMuteMinutes: number;
  nextMuteMinutes: number;
  forgetAfterDays: number | null;
};
type Limits = Counts & Choices & { automatic: boolean; onlyConnected: boolean };

const muteOptions = [
  { value: 10, label: '10 minutos' },
  { value: 60, label: '1 hora' },
  { value: 1440, label: '24 horas' },
  { value: 10080, label: '7 días' },
];
const forgetOptions = [
  { value: 7, label: '7 días' },
  { value: 30, label: '30 días' },
  { value: 90, label: '90 días' },
  { value: null, label: 'Nunca' },
];

type CountLine = { name: keyof Counts; label: string; maximum: number };
type ChoiceLine = {
  name: keyof Choices;
  label: string;
  options: { value: number | null; label: string }[];
};
type Line = CountLine | ChoiceLine;

const lines: Line[] = [
  { name: 'messagesPerMinute', label: 'Mensajes por minuto', maximum: 60 },
  { name: 'warnings', label: 'Avisos antes de silenciar', maximum: 10 },
  { name: 'firstMuteMinutes', label: 'Primer silencio', options: muteOptions },
  { name: 'nextMuteMinutes', label: 'Siguientes silencios', options: muteOptions },
  { name: 'mutes', label: 'Silencios antes de bloquear', maximum: 10 },
  { name: 'forgetAfterDays', label: 'Olvidar avisos tras', options: forgetOptions },
];

@Component({
  imports: [LoadError, Note, Page, SubmitButton, Toggle],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page heading="Límites" [back]="back" [task]="true">
        <div class="bot-page narrower">
          @if (limits.value(); as current) {
            @if (change.problem()) {
              <nx-note kind="bad">{{ problemText() }}</nx-note>
            }
            <ul class="list conditions">
              <li>
                <nx-toggle
                  label="Moderación automática"
                  [checked]="current.automatic"
                  (checkedChange)="write({ automatic: $event })"
                  [disabled]="busy()"
                />
              </li>
              @for (line of lines; track line.name) {
                <li class="limit">
                  <label [for]="line.name">
                    {{ line.label }}
                    @if (mistakes()[line.name]; as mistake) {
                      <span class="field-error" [id]="line.name + '-error'">{{ mistake }}</span>
                    }
                  </label>
                  @if ('options' in line) {
                    <select
                      #choice
                      class="input"
                      [id]="line.name"
                      [disabled]="busy() || !current.automatic"
                      (change)="choose(line, choice.selectedIndex)"
                    >
                      @for (option of line.options; track option.label) {
                        <option [selected]="option.value === current[line.name]">
                          {{ option.label }}
                        </option>
                      }
                    </select>
                  } @else {
                    <input
                      #box
                      class="input number"
                      inputmode="numeric"
                      autocomplete="off"
                      maxlength="2"
                      [id]="line.name"
                      [value]="typed()[line.name] ?? current[line.name]"
                      [disabled]="busy() || !current.automatic"
                      [attr.aria-invalid]="mistakes()[line.name] ? true : null"
                      [attr.aria-describedby]="mistakes()[line.name] ? line.name + '-error' : null"
                      (input)="count(line.name, box.value)"
                    />
                  }
                </li>
              }
            </ul>
            <div class="list conditions">
              <nx-toggle
                label="Responder solo a cuentas conectadas"
                [checked]="current.onlyConnected"
                (checkedChange)="write({ onlyConnected: $event })"
                [disabled]="busy()"
              />
            </div>
            <button
              class="wide-only"
              nxSubmit
              busyLabel="Guardando"
              [busy]="busy()"
              [disabled]="!ready()"
            >
              Guardar
            </button>
          } @else if (limits.failure()) {
            <nx-load-error (retry)="limits.load()" />
          } @else {
            <span class="skeleton block" aria-busy="true"></span>
            <span class="skeleton control"></span>
          }
        </div>
        @if (limits.value()) {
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
export class LimitsPage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly back = backToBot;
  protected readonly lines = lines;
  protected readonly change = createChange();
  protected readonly limits = createLoader(() => this.api.get<Limits>(`${BOT_API}/limits`));
  protected readonly typed = signal<Partial<Record<Line['name'], string>>>({});
  protected readonly mistakes = computed(() => {
    const mistakes: Partial<Record<Line['name'], string>> = {};
    for (const line of lines) {
      const typed = this.typed()[line.name];
      if (!('maximum' in line) || typed === undefined) continue;
      if (!/^\d+$/.test(typed) || +typed < 1 || +typed > line.maximum) {
        mistakes[line.name] = `Entre 1 y ${line.maximum}`;
      }
    }
    return mistakes;
  });
  protected readonly ready = computed(() => Object.keys(this.mistakes()).length === 0);
  protected readonly busy = computed(() => !!this.change.busy());
  protected readonly problemText = computed(() => problemText(this.change.problem()));

  protected write(changes: Partial<Limits>) {
    const current = this.limits.value();
    if (current) this.limits.set({ ...current, ...changes });
  }

  protected choose(line: ChoiceLine, index: number) {
    this.write({ [line.name]: line.options[index]?.value });
  }

  protected count(name: Line['name'], typed: string) {
    this.typed.update((all) => ({ ...all, [name]: typed }));
  }

  protected async save() {
    const current = this.limits.value();
    if (!current || !this.ready()) return;
    const counts = Object.fromEntries(
      Object.entries(this.typed()).map(([name, typed]) => [name, Number(typed)]),
    );
    const saved = await this.change.run('save', () =>
      this.api.put(`${BOT_API}/limits`, { ...current, ...counts }),
    );
    if (saved) this.toasts.show('Límites guardados');
  }
}
