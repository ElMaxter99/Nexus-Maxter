import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { plural } from '../core/text';
import { Toasts } from '../core/toasts';
import type { EnvironmentName } from '../projects/project-details';
import { type BackLink, Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { Progress } from '../ui/progress';
import { Segments } from '../ui/segments';
import { SubmitButton } from '../ui/submit-button';
import { Toggle } from '../ui/toggle';
import {
  type Change,
  type Configuration,
  configurationPath,
  SECRET_MASK,
  type VariableKind,
} from './configuration';
import {
  type Candidate,
  type FileCandidate,
  hidesByDefault,
  type ImportState,
  looksSecret,
  planFiles,
  planImport,
} from './import-plan';
import type { ImportSource } from './import-source';
import { encryptSecret } from './sealing';

const LONGEST = 32_000;
const states: Record<ImportState, string> = {
  added: 'Nueva',
  changed: 'Cambiada',
  same: 'Igual',
  empty: 'Sin valor',
};

type Filter = 'all' | 'added' | 'secret';
type ChosenFile = { fileName: string; content: string };

@Component({
  selector: 'nx-import-review',
  imports: [
    Badge,
    Dialog,
    EnvironmentTag,
    Icon,
    NeedsConnection,
    NgTemplateOutlet,
    Note,
    Page,
    Progress,
    RouterLink,
    Segments,
    SubmitButton,
    Toggle,
  ],
  template: `
    <nx-page heading="Revisar .env" [back]="back()">
      <p class="place">
        <nx-environment-tag [name]="environment()" />
        <strong class="mono">{{ source().name }}</strong>
      </p>
      <div class="pills" role="group" aria-label="Variables">
        @for (option of filters(); track option.value) {
          <button
            class="status-pill"
            type="button"
            [attr.aria-pressed]="filter() === option.value"
            [disabled]="option.total === 0"
            (click)="filter.set(option.value)"
          >
            {{ option.label }}
            <span class="mono">{{ option.total }}</span>
          </button>
        }
      </div>
      @if (lacksCode()) {
        <nx-note kind="wait" icon="warning">
          Falta el código de recuperación
          <button action class="button primary" type="button" (click)="codeAsked.emit()">
            <nx-icon name="key" [size]="18" />
            Crear código
          </button>
        </nx-note>
      }
      @if (attempt.notice(); as notice) {
        <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
      }
      @if (encrypted() !== undefined) {
        <nx-progress label="Cifrando" status="Cifrando" [done]="encrypted()!" [total]="total()" />
      }
      <section class="column has-table" aria-label="Variables del archivo">
        <h2>Variables</h2>
        <ul class="list">
          @for (candidate of shown(); track candidate.name) {
            <li class="imported">
              <span class="identity-row">
                <span class="lines">
                  <strong class="mono variable-name">{{ candidate.name }}</strong>
                  <span class="variable-value">
                    <ng-container
                      [ngTemplateOutlet]="shownValue"
                      [ngTemplateOutletContext]="{ $implicit: candidate }"
                    />
                  </span>
                </span>
                <ng-container
                  [ngTemplateOutlet]="reveal"
                  [ngTemplateOutletContext]="{ $implicit: candidate }"
                />
                <nx-badge class="plain-badge" [kind]="kindOf(candidate.state)">{{
                  states[candidate.state]
                }}</nx-badge>
              </span>
              <nx-segments
                [label]="'Tipo de ' + candidate.name"
                [options]="kinds"
                [value]="candidate.kind"
                [disabled]="candidate.fixed || attempt.busy()"
                (valueChange)="setKind(candidate, $event)"
              />
            </li>
          }
        </ul>
        <table class="table variables imports" aria-label="Variables del archivo">
          <thead>
            <tr>
              <th scope="col" class="col-name">Nombre</th>
              <th scope="col">Valor</th>
              <th scope="col" class="col-kind">Tipo</th>
              <th scope="col" class="col-state">Estado</th>
            </tr>
          </thead>
          <tbody>
            @for (candidate of shown(); track candidate.name) {
              <tr>
                <th scope="row" class="mono variable-name">{{ candidate.name }}</th>
                <td>
                  <span class="identity-row">
                    <span class="lines variable-value">
                      <ng-container
                        [ngTemplateOutlet]="shownValue"
                        [ngTemplateOutletContext]="{ $implicit: candidate }"
                      />
                    </span>
                    <ng-container
                      [ngTemplateOutlet]="reveal"
                      [ngTemplateOutletContext]="{ $implicit: candidate }"
                    />
                  </span>
                </td>
                <td>
                  <nx-segments
                    [label]="'Tipo de ' + candidate.name"
                    [options]="kinds"
                    [value]="candidate.kind"
                    [disabled]="candidate.fixed || attempt.busy()"
                    (valueChange)="setKind(candidate, $event)"
                  />
                </td>
                <td>
                  <nx-badge class="plain-badge" [kind]="kindOf(candidate.state)">{{
                    states[candidate.state]
                  }}</nx-badge>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </section>
      @if (fileRows().length) {
        <section class="column" aria-label="Archivos">
          <h2>Archivos</h2>
          <ul class="list">
            @for (row of fileRows(); track row.name) {
              <li class="row">
                <span class="tile"><nx-icon name="file" [size]="18" /></span>
                <span class="lines">
                  <strong class="mono variable-name">{{ row.name }}</strong>
                  @if (row.fileName) {
                    <span class="label-sub mono">{{ row.fileName }}</span>
                  } @else {
                    <span class="label-sub" [class.alarming]="!row.isKnown">{{
                      row.isKnown ? 'Guardado' : 'Sin archivo'
                    }}</span>
                  }
                </span>
                @if (row.fileName) {
                  <nx-badge class="plain-badge" [kind]="kindOf(row.isKnown ? 'changed' : 'added')">{{
                    states[row.isKnown ? 'changed' : 'added']
                  }}</nx-badge>
                } @else {
                  <button
                    class="button"
                    type="button"
                    [disabled]="attempt.busy()"
                    [attr.aria-label]="'Elegir ' + row.name"
                    (click)="file.click()"
                  >
                    <nx-icon name="file" [size]="18" />
                    Elegir
                  </button>
                }
                <input
                  #file
                  type="file"
                  hidden
                  [attr.aria-label]="'Archivo de ' + row.name"
                  (change)="chooseFile(row, file)"
                />
              </li>
            }
          </ul>
        </section>
      }
      @if (!configuration().declared) {
        <div class="card toggle-card">
          <nx-toggle label="Crear nexus.yaml" [(checked)]="declares" [disabled]="attempt.busy()" />
        </div>
      }
      <div class="actions wide-only">
        <button
          nxNeedsConnection
          nxSubmit
          type="button"
          busyLabel="Guardando"
          [busy]="attempt.busy()"
          [disabled]="total() === 0 || attempt.locked() || lacksCode()"
          (click)="save()"
        >
          Guardar {{ total() }}
        </button>
        <a class="button" [routerLink]="back().path" [queryParams]="back().query">Cancelar</a>
      </div>
      <ng-container foot>
        <button
          nxNeedsConnection
          nxSubmit
          class="phone-only"
          type="button"
          busyLabel="Guardando"
          [busy]="attempt.busy()"
          [disabled]="total() === 0 || attempt.locked() || lacksCode()"
          (click)="save()"
        >
          Guardar {{ total() }}
        </button>
      </ng-container>
    </nx-page>
    @if (exposing(); as name) {
      <nx-dialog [label]="'Pasar ' + name + ' a configuración'" (closed)="protect(name)">
        <h2 class="mono variable-name">{{ name }}</h2>
        <nx-note kind="wait" icon="warning">Quedará sin cifrar en GitHub</nx-note>
        <div class="actions">
          <button class="button" type="button" (click)="protect(name)">Cancelar</button>
          <button class="button danger grow" type="button" (click)="exposing.set(undefined)">
            Pasar a configuración
          </button>
        </div>
      </nx-dialog>
    }
    <ng-template #shownValue let-candidate>
      @if (!candidate.value) {
        <span class="muted">Vacío</span>
      } @else if ((candidate.kind === 'value' && exposing() !== candidate.name) || revealed().has(candidate.name)) {
        <span class="mono file-value">{{ candidate.value }}</span>
      } @else {
        <span class="mono" aria-hidden="true">{{ mask }}</span>
        <span class="visually-hidden">Secreto</span>
      }
    </ng-template>
    <ng-template #reveal let-candidate>
      @if (candidate.kind === 'secret' && candidate.value) {
        <button
          class="icon-button"
          type="button"
          [attr.aria-label]="(revealed().has(candidate.name) ? 'Tapar ' : 'Ver ') + candidate.name"
          (click)="toggle(candidate.name)"
        >
          <nx-icon [name]="revealed().has(candidate.name) ? 'conceal' : 'eye'" [size]="20" />
        </button>
      }
    </ng-template>
  `,
})
export class ImportReview {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  protected readonly attempt = new Attempt();
  readonly componentId = input.required<string>();
  readonly environment = input.required<EnvironmentName>();
  readonly configuration = input.required<Configuration>();
  readonly source = input.required<ImportSource>();
  readonly back = input.required<BackLink>();
  readonly codeAsked = output<void>();

  protected readonly mask = SECRET_MASK;
  protected readonly states = states;
  protected readonly kinds = [
    { value: 'value', label: 'Configuración' },
    { value: 'secret', label: 'Secreto' },
  ] as const;
  protected readonly filter = signal<Filter>('all');
  protected readonly revealed = signal<ReadonlySet<string>>(new Set());
  /** A secret on its way to be kept as plain configuration. */
  protected readonly exposing = signal<string | undefined>(undefined);
  protected readonly declares = signal(true);
  protected readonly encrypted = signal<number | undefined>(undefined);
  private readonly chosen = signal<Partial<Record<string, VariableKind>>>({});
  private readonly files = signal<Partial<Record<string, ChosenFile>>>({});

  protected readonly candidates = computed(() =>
    planImport(this.source().values, this.configuration(), this.environment(), this.chosen()),
  );
  protected readonly filters = computed(() =>
    (
      [
        { value: 'all', label: 'Todas' },
        { value: 'added', label: 'Nuevas' },
        { value: 'secret', label: 'Secretos' },
      ] as const
    ).map((option) => ({ ...option, total: this.matching(option.value).length })),
  );
  protected readonly shown = computed(() => this.matching(this.filter()));
  protected readonly fileRows = computed(() =>
    planFiles(this.source().values, this.configuration()).map((candidate) => ({
      ...candidate,
      fileName: this.files()[candidate.name]?.fileName,
    })),
  );
  private readonly pending = computed(() =>
    this.candidates().filter(({ state }) => state === 'added' || state === 'changed'),
  );
  protected readonly total = computed(
    () => this.pending().length + this.fileRows().filter(({ fileName }) => fileName).length,
  );

  protected readonly lacksCode = computed(
    () =>
      !this.configuration().recipients.recovery &&
      (this.pending().some(({ kind }) => kind === 'secret') ||
        this.fileRows().some(({ fileName }) => fileName)),
  );

  protected kindOf(state: ImportState) {
    if (state === 'added') return 'ok';
    return state === 'changed' ? 'new' : 'off';
  }

  protected toggle(name: string) {
    this.revealed.update((known) => {
      const next = new Set(known);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }

  protected setKind({ name, value }: Candidate, kind: VariableKind) {
    this.keep(name, kind);
    if (kind === 'value' && looksSecret(name, value)) this.exposing.set(name);
  }

  protected protect(name: string) {
    this.keep(name, 'secret');
    this.exposing.set(undefined);
  }

  protected async chooseFile({ name }: FileCandidate, box: HTMLInputElement) {
    const file = box.files?.[0];
    box.value = '';
    if (!file) return;
    const content = file.size > LONGEST ? '' : await file.text().catch(() => '');
    if (!content || content.includes('\0')) {
      this.toasts.show('Ese archivo no sirve', 'bad');
      return;
    }
    this.files.update((files) => ({ ...files, [name]: { fileName: file.name, content } }));
  }

  protected async save() {
    if (this.total() === 0) return;
    let saved: string[] | undefined;
    const done = await this.attempt.run(async () => {
      const changes = await this.encryptAll();
      const path = `${configurationPath(this.componentId(), this.environment())}/changes`;
      const outcome = await this.confirmation.guard(() => this.api.put(path, { changes }));
      if (outcome !== cancelled) saved = Object.keys(changes);
    }, 'GitHub');
    this.encrypted.set(undefined);
    if (!done || !saved) return;
    const text = `${plural(saved.length, 'guardada', 'guardadas')}${await this.declare()}`;
    await this.leave(text, saved);
  }

  private async encryptAll() {
    const { recipients } = this.configuration();
    const changes: Record<string, Change> = {};
    const seal = async (name: string, value: string, hidden: boolean) => {
      changes[name] = {
        kind: 'secret',
        value: await encryptSecret(value, recipients, hidden),
        hidden,
      };
    };
    this.encrypted.set(0);
    for (const { name, value, kind, hidden } of this.pending()) {
      if (kind === 'secret') await seal(name, value, hidden);
      else changes[name] = { kind: 'value', value };
      this.encrypted.update((count = 0) => count + 1);
    }
    for (const { name, hidden } of this.fileRows()) {
      const file = this.files()[name];
      if (!file) continue;
      await seal(name, file.content, hidden);
      this.encrypted.update((count = 0) => count + 1);
    }
    return changes;
  }

  /**
   * Only what has a value: anything else would be missing in every deployment.
   * The values are already safe, so failing here only leaves the file to be written by hand.
   */
  private async declare() {
    if (this.configuration().declared || !this.declares()) return '';
    const path = `${configurationPath(this.componentId(), this.environment())}/specification`;
    const variables = Object.fromEntries([
      ...this.candidates()
        .filter(({ state }) => state !== 'empty')
        .map(({ name, value, kind }) => [
          name,
          {
            secret: kind === 'secret',
            file: /[\r\n]/.test(value),
            hidden: kind === 'secret' && hidesByDefault(name, 'pre'),
          },
        ]),
      ...this.fileRows()
        .filter(({ isKnown, fileName }) => isKnown || fileName)
        .map(({ name, hidden }) => [name, { secret: true, file: true, hidden }]),
    ]);
    try {
      const { number } = await this.api.post<{ number: number }>(path, { variables });
      return ` y nexus.yaml en la PR ${number}`;
    } catch {
      return ', pero sin nexus.yaml';
    }
  }

  private async leave(text: string, names: string[]) {
    const id = this.componentId();
    const environment = this.environment();
    const show = () =>
      this.router.navigate(['/components', id, 'configuration'], {
        queryParams: { environment },
        replaceUrl: true,
      });
    await show();
    this.toasts.show(text, 'ok', {
      label: 'Deshacer',
      run: async () => {
        try {
          await this.api.post(`${configurationPath(id, environment)}/discard`, { names });
          await this.router.navigateByUrl(`/components/${id}`, { skipLocationChange: true });
          await show();
        } catch {
          this.toasts.show('No se ha podido deshacer', 'bad');
        }
      },
    });
  }

  private matching(filter: Filter) {
    const candidates = this.candidates();
    if (filter === 'added') return candidates.filter(({ state }) => state === 'added');
    if (filter === 'secret') return candidates.filter(({ kind }) => kind === 'secret');
    return candidates;
  }

  private keep(name: string, kind: VariableKind) {
    this.chosen.update((chosen) => ({ ...chosen, [name]: kind }));
  }
}
