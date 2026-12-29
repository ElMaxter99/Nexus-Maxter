import { Component, computed, input, model, output, signal } from '@angular/core';
import { plural } from '../core/text';
import type { EnvironmentName } from '../projects/project-details';
import { type BackLink, Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { type LineProblem, parseDotenv } from './dotenv';

const LARGEST = 500_000;

export type ImportSource = { name: string; values: Map<string, string> };

@Component({
  selector: 'nx-import-source',
  imports: [Icon, Note, Page, Segments],
  template: `
    <nx-page heading="Importar .env" [back]="back()">
      <div class="column review">
        @if (options().length > 1) {
          <nx-segments class="environment-segments" label="Entorno" [options]="options()" [(value)]="environment" />
        }
        @if (failure(); as text) {
          <nx-note kind="bad">{{ text }}</nx-note>
        }
        @if (problems().length) {
          <nx-note kind="bad">{{ problemsText() }}</nx-note>
          <ul class="list" aria-label="Líneas por corregir">
            @for (problem of problems(); track problem.line) {
              <li class="row line-problem">
                <span class="mono muted">Línea {{ problem.line }}</span>
                <span class="lines">
                  <strong class="mono variable-name">{{ problem.subject }}</strong>
                  <span class="field-error">{{ problem.text }}</span>
                </span>
              </li>
            }
          </ul>
        }
        <div
          class="card drop"
          [class.over]="over()"
          [class.wrong]="problems().length || failure()"
          (dragover)="$event.preventDefault(); over.set(true)"
          (dragleave)="over.set(false)"
          (drop)="drop($event)"
        >
          @if (reading(); as name) {
            <span class="drop-status" role="status">
              <nx-icon name="spinner" [size]="24" />
              <strong>Leyendo {{ name }}</strong>
            </span>
          } @else {
            <nx-icon name="file" [size]="28" />
            <button class="button primary" type="button" (click)="file.click()">
              <nx-icon name="upload" [size]="18" />
              Elegir .env
            </button>
          }
          <input #file type="file" hidden aria-label="Archivo .env" (change)="choose(file)" />
        </div>
        <div class="titled">
          <label class="label" for="pasted">Pegar</label>
          <textarea
            id="pasted"
            class="input area mono"
            rows="4"
            placeholder="API_PORT=3303"
            autocomplete="off"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
            [value]="pasted()"
            (input)="pasted.set($any($event.target).value)"
          ></textarea>
        </div>
        <div class="actions wide-only">
          <button class="button primary" type="button" [disabled]="!pasted().trim()" (click)="parse('Pegado', pasted())">
            Continuar
          </button>
        </div>
      </div>
      <ng-container foot>
        <button class="button primary phone-only" type="button" [disabled]="!pasted().trim()" (click)="parse('Pegado', pasted())">
          Continuar
        </button>
      </ng-container>
    </nx-page>
  `,
})
export class ImportSourcePicker {
  readonly back = input.required<BackLink>();
  readonly environments = input.required<EnvironmentName[]>();
  readonly environment = model.required<EnvironmentName>();
  readonly read = output<ImportSource>();

  protected readonly pasted = signal('');
  protected readonly over = signal(false);
  protected readonly reading = signal<string | undefined>(undefined);
  protected readonly failure = signal<string | undefined>(undefined);
  protected readonly problems = signal<LineProblem[]>([]);
  protected readonly problemsText = computed(() =>
    plural(this.problems().length, 'línea por corregir', 'líneas por corregir'),
  );
  protected readonly options = computed(() =>
    this.environments().map((value) => ({ value, label: value.toUpperCase() })),
  );

  protected choose(box: HTMLInputElement) {
    const file = box.files?.[0];
    box.value = '';
    if (file) void this.open(file);
  }

  protected drop(event: DragEvent) {
    event.preventDefault();
    this.over.set(false);
    const file = event.dataTransfer?.files[0];
    if (file && !this.reading()) void this.open(file);
  }

  protected parse(name: string, text: string) {
    this.failure.set(undefined);
    const { values, problems } = parseDotenv(text);
    this.problems.set(problems);
    if (problems.length > 0) return;
    if (values.size === 0) this.failure.set('No tiene variables');
    else this.read.emit({ name, values });
  }

  private async open(file: File) {
    this.problems.set([]);
    if (file.size > LARGEST) {
      this.failure.set('El archivo es demasiado grande');
      return;
    }
    this.reading.set(file.name);
    try {
      this.parse(file.name, await file.text());
    } catch {
      this.failure.set('No se ha podido leer');
    } finally {
      this.reading.set(undefined);
    }
  }
}
