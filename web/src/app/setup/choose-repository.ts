import { Component, computed, inject, input, signal } from '@angular/core';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { SelectField } from '../ui/select-field';
import { Choice } from './choice';
import { Disconnected } from './disconnected';
import { Draft } from './draft';
import { GitHubAccess } from './github-access';
import { isDisconnected, providerText } from './provider-text';
import { shortName } from './setup';
import { SetupStep } from './setup-step';

const ownerOf = (repository: string) => repository.split('/')[0] ?? '';

@Component({
  selector: 'nx-choose-repository',
  imports: [Choice, Disconnected, Field, GitHubAccess, Icon, LoadError, SelectField, SetupStep],
  template: `
    <nx-setup-step [step]="1" [total]="total()">
      @if (draft.repositories.failure(); as failure) {
        @if (isDisconnected(failure)) {
          <nx-disconnected provider="github" />
        } @else {
          <nx-load-error [text]="providerText(failure)" (retry)="draft.repositories.load()" />
        }
      } @else {
        <div class="column choices">
          <nx-select-field label="Cuenta" [options]="owners()" [(value)]="owner" />
          <nx-field label="Repositorio" placeholder="Buscar" [(value)]="search" />
          @if (draft.repositories.value()) {
            <div class="column choices" role="radiogroup" aria-label="Repositorio">
              @for (repository of found(); track repository.name) {
                <nx-choice
                  group="repository"
                  icon="branch"
                  [label]="shortName(repository.name)"
                  [detail]="detailOf(repository)"
                  [checked]="repository.name === draft.repository()?.name"
                  (chosen)="draft.choose(repository)"
                />
              }
            </div>
          } @else {
            @for (row of [1, 2, 3, 4]; track row) {
              <div class="option" aria-busy="true">
                <span class="skeleton tile large"></span>
                <span class="lines stack tight">
                  <span class="skeleton text"></span>
                  <span class="skeleton text short"></span>
                </span>
              </div>
            }
          }
        </div>
        @if (draft.repositories.value() && found().length === 0) {
          <div class="empty" role="status">
            <span class="emblem accent"><nx-icon name="search" [size]="32" /></span>
            <h2>Sin resultados</h2>
            <nx-github-access>Elegir repositorios en GitHub</nx-github-access>
          </div>
        }
      }
      @if (!draft.repositories.failure()) {
        <button
          foot
          class="button primary"
          type="button"
          [disabled]="!draft.repository()"
          (click)="draft.open(2)"
        >
          Siguiente
        </button>
      }
    </nx-setup-step>
  `,
})
export class ChooseRepository {
  protected readonly draft = inject(Draft);
  readonly total = input.required<number>();
  protected readonly owner = signal('');
  protected readonly search = signal('');
  protected readonly shortName = shortName;
  protected readonly providerText = providerText;
  protected readonly isDisconnected = isDisconnected;

  protected readonly owners = computed(() => [
    { value: '', label: 'Todas' },
    ...[...new Set(this.draft.repositories.value()?.map(({ name }) => ownerOf(name)))].map(
      (name) => ({ value: name, label: name }),
    ),
  ]);

  protected readonly found = computed(() => {
    const search = this.search().trim().toLowerCase();
    return (this.draft.repositories.value() ?? []).filter(
      ({ name }) =>
        (!this.owner() || ownerOf(name) === this.owner()) && name.toLowerCase().includes(search),
    );
  });

  protected detailOf(repository: { name: string; private: boolean }) {
    return `${ownerOf(repository.name)} · ${repository.private ? 'Privado' : 'Público'}`;
  }
}
