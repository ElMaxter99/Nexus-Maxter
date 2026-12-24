import { Component, computed, inject } from '@angular/core';
import { EnvironmentTag } from '../ui/environment-tag';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { SelectField } from '../ui/select-field';
import { Toggle } from '../ui/toggle';
import { Draft } from './draft';
import { SetupStep } from './setup-step';

@Component({
  selector: 'nx-edit-environments',
  imports: [EnvironmentTag, Field, Icon, SelectField, SetupStep, Toggle],
  template: `
    <form (submit)="$event.preventDefault(); next()">
      <nx-setup-step [step]="3" [total]="4">
        <div class="columns">
          <nx-field label="Nombre" [(value)]="draft.name" [error]="draft.nameError()" />
        </div>
        <div class="columns">
          @for (form of draft.included(); track form.name) {
            <section class="card" [attr.aria-label]="form.name.toUpperCase()">
              <div class="card-head">
                <nx-environment-tag [name]="form.name" />
                <button
                  class="icon-button"
                  type="button"
                  [attr.aria-label]="'Quitar ' + form.name.toUpperCase()"
                  (click)="form.included.set(false)"
                >
                  <nx-icon name="close" />
                </button>
              </div>
              @if (server) {
                <nx-field label="Dirección" [(value)]="form.url" [error]="form.urlError()" />
              }
              @if (form.name === 'pre') {
                <nx-field
                  label="Rama"
                  [mono]="true"
                  [(value)]="form.branch"
                  [error]="form.branchError()"
                />
              }
              @if (current()) {
                @if (choosesWorkflow()) {
                  <nx-select-field
                    label="Workflow"
                    [options]="workflows()"
                    [(value)]="form.workflow"
                  />
                }
              } @else if (server) {
                <nx-field
                  label="Carpeta"
                  [mono]="true"
                  [(value)]="form.directory"
                  [error]="form.directoryError()"
                />
              } @else {
                <nx-select-field label="Comando" [options]="scripts()" [(value)]="form.script" />
              }
              @if (form.name === 'pro') {
                @if (draft.hasIos() && !current()) {
                  <nx-toggle label="iOS" [(checked)]="draft.ios" />
                }
                <nx-toggle label="Aprobación manual" [(checked)]="form.requiresApproval" />
              }
            </section>
          }
        </div>
        @if (missing(); as form) {
          <button class="button add" type="button" (click)="draft.include(form)">
            <nx-icon name="plus" [size]="18" />
            Añadir entorno
          </button>
        }
        <button foot class="button primary" type="submit" [disabled]="!draft.environmentsReady()">
          Siguiente
        </button>
      </nx-setup-step>
    </form>
  `,
})
export class EditEnvironments {
  protected readonly draft = inject(Draft);
  protected readonly server = this.draft.target() === 'server';
  protected readonly current = computed(() => this.draft.source() === 'current');

  protected readonly workflows = computed(() =>
    (this.draft.review()?.inspection.workflows ?? []).map(({ file }) => ({
      value: file,
      label: file,
    })),
  );
  protected readonly choosesWorkflow = computed(
    () => this.workflows().length > this.draft.currentEnvironments(),
  );
  protected readonly scripts = computed(() => {
    const all = this.draft.review()?.inspection.scripts ?? [];
    const builds = all.filter((name) => /build|compile/.test(name));
    return (builds.length ? builds : all.length ? all : ['build']).map((name) => ({
      value: name,
      label: name,
    }));
  });

  protected readonly missing = computed(() =>
    this.current() && this.draft.unusedWorkflows().length === 0
      ? undefined
      : this.draft.environments().find((form) => !form.included()),
  );

  protected next() {
    if (this.draft.environmentsReady()) void this.draft.open(4);
  }
}
