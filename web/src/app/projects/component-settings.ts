import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Toasts } from '../core/toasts';
import { ComponentWorkflows } from '../setup/component-workflows';
import type { TemplateTarget } from '../setup/setup';
import { Page } from '../shell/page';
import { EnvironmentTag } from '../ui/environment-tag';
import { Field } from '../ui/field';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SelectField } from '../ui/select-field';
import { SubmitButton } from '../ui/submit-button';
import {
  byImportance,
  type EnvironmentName,
  type FullComponent,
  providerNames,
} from './project-details';
import { RemoveDialog } from './remove-dialog';

const EVERY_OTHER_BRANCH = '';

@Component({
  imports: [
    ComponentWorkflows,
    EnvironmentTag,
    Field,
    LoadError,
    Note,
    Page,
    RemoveDialog,
    SelectField,
    SubmitButton,
  ],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page
        [heading]="component.value() ? 'Ajustes de ' + component.value()?.name : 'Ajustes'"
        [back]="back()"
        form="open"
        [task]="true"
      >
        @if (component.value(); as current) {
          @if (attempt.notice(); as notice) {
            @if (!taken()) {
              <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
            }
          }
          <nx-field
            label="Nombre"
            [value]="name()"
            (valueChange)="rename($event)"
            [error]="taken() ? 'Ya hay un componente con ese nombre' : undefined"
            [disabled]="attempt.busy()"
          />
          <h2>Entornos</h2>
          <ul class="list">
            @for (environment of environments(); track environment.name) {
              <li class="row environment-branch">
                <nx-environment-tag [name]="environment.name" />
                @if (environment.editable) {
                  <nx-select-field
                    class="lines"
                    label="Rama"
                    [options]="environment.options"
                    [value]="environment.branch"
                    (valueChange)="choose(environment.name, $event)"
                    [disabled]="attempt.busy()"
                  />
                } @else {
                  <dl class="facts lines">
                    <div>
                      <dt>Rama</dt>
                      <dd>{{ environment.branch }}</dd>
                    </div>
                  </dl>
                }
              </li>
            }
          </ul>
          @if (template(); as target) {
            <nx-component-workflows [id]="id()" [target]="target" />
          }
          <button class="button ghost phone-only" type="button" (click)="asking.set(true)">
            Quitar componente
          </button>
        } @else if (component.failure()) {
          <nx-load-error (retry)="component.load()" />
        } @else {
          <span class="skeleton control" aria-busy="true"></span>
          <span class="skeleton half-block"></span>
        }
        @if (component.value()) {
          <ng-container foot>
            <button
              nxSubmit
              busyLabel="Guardando"
              [busy]="attempt.busy()"
              [disabled]="!name().trim() || taken()"
            >
              Guardar
            </button>
            <button class="button ghost wide-only" type="button" (click)="asking.set(true)">
              Quitar componente
            </button>
          </ng-container>
        }
      </nx-page>
    </form>
    @if (asking()) {
      <nx-remove-dialog
        [name]="component.value()?.name ?? ''"
        [consequence]="consequence()"
        [path]="path()"
        (removed)="leave()"
        (closed)="asking.set(false)"
      />
    }
  `,
})
export class ComponentSettings {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  readonly id = input.required<string>();
  protected readonly name = signal('');
  protected readonly taken = signal(false);
  protected readonly asking = signal(false);
  protected readonly attempt = new Attempt();
  private readonly branches = signal<string[]>([]);
  private readonly chosen = signal<Partial<Record<EnvironmentName, string>>>({});
  protected readonly path = computed(() => `/components/${this.id()}`);
  protected readonly component = createLoader(async () => {
    const component = await this.api.get<FullComponent>(this.path());
    this.name.set(component.name);
    void this.loadBranches(component);
    return component;
  });
  protected readonly back = computed(() => ({
    path: this.path(),
    label: this.component.value()?.name ?? 'Componente',
  }));
  protected readonly environments = computed(() => {
    const component = this.component.value();
    return [...(component?.environments ?? [])].sort(byImportance).map(({ name, branch }) => {
      const current = branch ?? EVERY_OTHER_BRANCH;
      const byVercel = component?.target === 'vercel';
      const editable =
        this.branches().length > 0 &&
        component?.target !== 'render' &&
        !(byVercel && name === 'pro');
      const names = new Set([...(branch ? [branch] : []), ...this.branches()]);
      return {
        name,
        branch: editable ? (this.chosen()[name] ?? current) : (branch ?? 'Resto de ramas'),
        editable,
        options: [
          ...(byVercel ? [{ value: EVERY_OTHER_BRANCH, label: 'Resto de ramas' }] : []),
          ...[...names].map((value) => ({ value, label: value })),
        ],
      };
    });
  });
  protected readonly template = computed(() => {
    const component = this.component.value();
    return component?.usesTemplate ? (component.target as TemplateTarget) : undefined;
  });
  protected readonly consequence = computed(() => {
    const target = this.component.value()?.target ?? 'server';
    const owners = [...new Set(['GitHub', providerNames[target]])];
    const untouched = `${owners.join(' y ')} ${owners.length > 1 ? 'siguen' : 'sigue'} igual`;
    return `Se quita de Nexus con su historial. ${untouched}.`;
  });

  protected rename(name: string) {
    this.name.set(name);
    this.taken.set(false);
  }

  protected choose(name: EnvironmentName, branch: string) {
    this.chosen.update((chosen) => ({ ...chosen, [name]: branch }));
  }

  protected save() {
    return this.attempt.run(async () => {
      const changed = (this.component.value()?.environments ?? []).flatMap(({ name, branch }) => {
        const chosen = this.chosen()[name];
        if (chosen === undefined || chosen === (branch ?? EVERY_OTHER_BRANCH)) return [];
        return [{ name, branch: chosen || null }];
      });
      try {
        await this.api.put(this.path(), {
          name: this.name().trim(),
          ...(changed.length > 0 && { environments: changed }),
        });
      } catch (error) {
        this.taken.set(error instanceof ApiProblem && error.code === 'nameTaken');
        throw error;
      }
      this.toasts.show(`${this.name().trim()} guardado`);
      await this.router.navigateByUrl(this.path());
    });
  }

  protected leave() {
    const component = this.component.value();
    this.toasts.show(`${component?.name} quitado`);
    return this.router.navigateByUrl(`/projects/${component?.projectId}`);
  }

  /** Without GitHub's answer the branches stay as plain text. */
  private async loadBranches({ repository, target }: FullComponent) {
    if (!repository || target === 'render') return;
    try {
      const { branches } = await this.api.get<{ branches: string[] }>(
        `/connections/github/repositories/${repository}`,
      );
      this.branches.set(branches);
    } catch {
      this.branches.set([]);
    }
  }
}
