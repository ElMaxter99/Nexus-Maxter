import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api } from '../core/api';
import { Toasts } from '../core/toasts';
import { type BackLink, Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SelectField } from '../ui/select-field';
import { SubmitButton } from '../ui/submit-button';
import type { VersionSettings } from './version';

type Choices = {
  settings: VersionSettings;
  branches: string[];
  manifests: string[];
  workflows: string[];
};

const NO_WORKFLOW = { value: 'none', label: 'No despliega' };

const changelogOptions = [
  { value: 'updated', label: 'CHANGELOG.md' },
  { value: 'untouched', label: 'No se actualiza' },
];

const optionsOf = (values: string[], current: string) => [
  ...(current ? [] : [{ value: '', label: 'Elegir' }]),
  ...[...new Set([...(current ? [current] : []), ...values])].map((value) => ({
    value,
    label: value,
  })),
];

@Component({
  selector: 'nx-version-settings',
  imports: [Icon, LoadError, Note, Page, SelectField, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page [heading]="creates() ? 'Crear versión' : 'Versiones'" [back]="back()" [task]="true">
        @if (settings(); as current) {
          @if (attempt.notice(); as notice) {
            <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
          }
          <div class="columns">
            <section class="column">
              <h2>Ramas y tag</h2>
              <div class="card version-fields">
                <div class="halves">
                  <nx-select-field
                    label="Sale de"
                    [options]="branchesFor(current.source)"
                    [value]="current.source"
                    (valueChange)="change({ source: $event })"
                    [disabled]="attempt.busy()"
                  />
                  <nx-select-field
                    label="Se publica en"
                    [options]="branchesFor(current.target)"
                    [value]="current.target"
                    (valueChange)="publishIn($event)"
                    [disabled]="attempt.busy()"
                  />
                </div>
                <nx-select-field
                  label="Número"
                  [options]="manifests()"
                  [value]="current.manifest"
                  (valueChange)="change({ manifest: $event })"
                  [disabled]="attempt.busy()"
                />
                <nx-select-field
                  label="Al crear el tag"
                  [options]="workflows()"
                  [value]="current.workflow"
                  (valueChange)="change({ workflow: $event })"
                  [disabled]="attempt.busy()"
                />
                <nx-select-field
                  label="Changelog"
                  [options]="changelogOptions"
                  [value]="current.changelog ? 'updated' : 'untouched'"
                  (valueChange)="change({ changelog: $event === 'updated' })"
                  [disabled]="attempt.busy()"
                />
              </div>
            </section>
            <section class="column version-align">
              <h2>Alinear después</h2>
              @if (current.align.length) {
                <ol class="list align-order">
                  @for (branch of current.align; track branch; let index = $index) {
                    <li class="row">
                      <span class="order" aria-hidden="true">{{ index + 1 }}</span>
                      <span class="lines mono">{{ branch }}</span>
                      <button
                        class="icon-button"
                        type="button"
                        [attr.aria-label]="'Subir ' + branch"
                        [disabled]="index === 0 || attempt.busy()"
                        (click)="raise(index)"
                      >
                        <nx-icon name="rocket" [size]="18" />
                      </button>
                      <button
                        class="icon-button"
                        type="button"
                        [attr.aria-label]="'Quitar ' + branch"
                        [disabled]="attempt.busy()"
                        (click)="remove(branch)"
                      >
                        <nx-icon name="trash" [size]="18" />
                      </button>
                    </li>
                  }
                </ol>
              }
              @if (adding()) {
                <nx-select-field
                  label="Rama"
                  [options]="remaining()"
                  value=""
                  (valueChange)="add($event)"
                />
              } @else {
                <button
                  class="button"
                  type="button"
                  [disabled]="remaining().length < 2 || attempt.busy()"
                  (click)="adding.set(true)"
                >
                  <nx-icon name="plus" [size]="18" />
                  Añadir rama
                </button>
              }
            </section>
          </div>
        } @else if (choices.failure()) {
          <nx-load-error (retry)="choices.load()" />
        } @else {
          <div class="columns" aria-busy="true">
            <span class="skeleton block"></span>
            <span class="skeleton half-block"></span>
          </div>
        }
        @if (settings(); as current) {
          <ng-container foot>
            <button
              nxSubmit
              busyLabel="Guardando"
              [busy]="attempt.busy()"
              [disabled]="!current.workflow"
            >
              {{ creates() ? 'Guardar y ensayar' : 'Guardar' }}
            </button>
          </ng-container>
        }
      </nx-page>
    </form>
  `,
})
export class VersionSettingsPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  readonly id = input.required<string>();
  /** Where to go back to when it is the first step of creating a version. */
  readonly creates = input<BackLink>();
  readonly saved = output();

  protected readonly changelogOptions = changelogOptions;
  protected readonly attempt = new Attempt();
  protected readonly adding = signal(false);
  protected readonly settings = signal<VersionSettings | undefined>(undefined);
  protected readonly choices = createLoader(async () => {
    const choices = await this.api.get<Choices>(this.path());
    this.settings.set(choices.settings);
    return choices;
  });
  protected readonly back = computed(
    () => this.creates() ?? { path: `/components/${this.id()}/settings`, label: 'Ajustes' },
  );
  protected readonly manifests = computed(() =>
    optionsOf(this.choices.value()?.manifests ?? [], this.settings()?.manifest ?? ''),
  );
  protected readonly workflows = computed(() => {
    const current = this.settings()?.workflow ?? '';
    const found = optionsOf(this.choices.value()?.workflows ?? [], current);
    return [...found.filter(({ value }) => value !== NO_WORKFLOW.value), NO_WORKFLOW];
  });
  protected readonly remaining = computed(() => {
    const { align = [], target = '' } = this.settings() ?? {};
    const branches = this.choices.value()?.branches ?? [];
    return optionsOf(
      branches.filter((branch) => branch !== target && !align.includes(branch)),
      '',
    );
  });

  protected branchesFor(current: string) {
    return optionsOf(this.choices.value()?.branches ?? [], current);
  }

  protected change(changes: Partial<VersionSettings>) {
    this.settings.update((settings) => settings && { ...settings, ...changes });
  }

  /** The branch it is published in already has the version. */
  protected publishIn(target: string) {
    const align = this.settings()?.align ?? [];
    this.change({ target, align: align.filter((branch) => branch !== target) });
  }

  protected raise(index: number) {
    const align = [...(this.settings()?.align ?? [])];
    align.splice(index - 1, 0, ...align.splice(index, 1));
    this.change({ align });
  }

  protected remove(branch: string) {
    this.change({ align: (this.settings()?.align ?? []).filter((name) => name !== branch) });
  }

  protected add(branch: string) {
    this.adding.set(false);
    if (branch) this.change({ align: [...(this.settings()?.align ?? []), branch] });
  }

  protected save() {
    return this.attempt.run(async () => {
      await this.api.put(this.path(), this.settings());
      if (this.creates()) return this.saved.emit();
      this.toasts.show('Versiones guardadas');
      await this.router.navigateByUrl(this.back().path);
    });
  }

  private path() {
    return `/components/${this.id()}/version/settings`;
  }
}
