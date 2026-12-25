import { Component, computed, inject, input, signal } from '@angular/core';
import { Api } from '../core/api';
import { displayName, relativeTime } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note as Notice } from '../ui/note';
import type { ComponentDetails, EnvironmentName, Note, Version } from './deployment';
import { createFollower } from './follow-operation';
import { type Release, ReleaseSheet } from './release-sheet';
import { shortCommit, versionName } from './wording';

type VersionDetails = Version & { failure: string | null; changesUrl: string };

@Component({
  imports: [NeedsConnection, Badge, EnvironmentTag, Icon, LoadError, Notice, Page, ReleaseSheet],
  template: `
    <nx-page [heading]="heading()" [back]="back()">
      @if (version.value() && component.value()) {
        @let current = version.value()!;
        <div class="columns version-page">
          <div class="column">
            <div class="card">
              <div class="identity-row">
                <nx-environment-tag [name]="environmentName()" />
                <span class="lines"></span>
                <nx-badge [kind]="current.active ? 'ok' : 'off'">
                  {{ current.active ? 'Activa' : current.expired ? 'Caducada' : 'Anterior' }}
                </nx-badge>
              </div>
              <dl class="facts">
                <div>
                  <dt>Desplegada</dt>
                  <dd>{{ when() }}</dd>
                </div>
                <div>
                  <dt>Commit</dt>
                  <dd>{{ shortCommit(current.commit) }}</dd>
                </div>
              </dl>
              @if (current.returnMethod || (current.url && !current.expired)) {
                <div class="actions wrapping">
                  @if (current.returnMethod) {
                    <button nxNeedsConnection class="button primary" type="button" (click)="open(current)">
                      <nx-icon
                        [name]="current.returnMethod === 'build' ? 'rocket' : 'retry'"
                        [size]="18"
                      />
                      {{
                        current.returnMethod === 'build'
                          ? 'Compilar y desplegar'
                          : 'Volver a esta versión'
                      }}
                    </button>
                  }
                  @if (current.url && !current.expired) {
                    <a nxNeedsConnection class="button" [href]="current.url" target="_blank" rel="noopener">
                      <nx-icon name="external" [size]="18" />
                      Abrir
                    </a>
                  }
                </div>
              }
            </div>
          </div>
          <div class="column">
            @if (current.failure && !current.notes) {
              <nx-note kind="bad">
                GitHub no responde
                <button action class="button" type="button" (click)="version.load()">Reintentar</button>
              </nx-note>
            }
            @for (group of groups(); track group.title) {
              @if (group.notes.length > 0) {
                <h2>{{ group.title }}</h2>
                <ul class="list">
                  @for (note of group.notes; track note.commit) {
                    <li>
                      <a class="row note-row" [href]="linkOf(note)" target="_blank" rel="noopener">
                        <span class="lines">
                          <span class="label-main">{{ note.title }}</span>
                          <span class="label-sub">
                            {{ note.pullRequest ? 'PR ' + note.pullRequest : shortCommit(note.commit) }}
                          </span>
                        </span>
                        <nx-icon class="muted" name="external" [size]="18" />
                      </a>
                    </li>
                  }
                </ul>
              }
            }
          </div>
        </div>
      } @else if (version.failure() || component.failure()) {
        <nx-load-error (retry)="version.load(); component.load()" />
      } @else {
        <div class="columns version-page" aria-busy="true">
          <div class="column"><span class="skeleton half-block"></span></div>
          <div class="column">
            <span class="skeleton heading"></span>
            <span class="skeleton block"></span>
          </div>
        </div>
      }
      @if (version.value()?.changesUrl; as link) {
        <ng-container foot>
          <a nxNeedsConnection class="button grow" [href]="link" target="_blank" rel="noopener">
            <nx-icon name="external" [size]="18" />
            Ver cambios en GitHub
          </a>
        </ng-container>
      }
    </nx-page>
    @if (release(); as chosen) {
      <nx-release-sheet
        [component]="component.value()!"
        [release]="chosen"
        (closed)="leave($event)"
        (finished)="returned()"
      />
    }
  `,
})
export class VersionPage {
  private readonly api = inject(Api);
  readonly id = input.required<string>();
  readonly environment = input.required<string>();
  readonly number = input.required<string>();

  protected readonly component = createLoader(() =>
    this.api.get<ComponentDetails>(`/components/${this.id()}`),
  );
  protected readonly version = createLoader(() =>
    this.api.get<VersionDetails>(
      `/components/${this.id()}/history/${this.environment()}/${this.number()}`,
    ),
  );
  protected readonly release = signal<Release | undefined>(undefined);
  private readonly follow = createFollower(() => this.returned());
  protected readonly environmentName = computed<EnvironmentName>(() =>
    this.environment() === 'pre' ? 'pre' : 'pro',
  );
  protected readonly back = computed(() => ({
    path: `/components/${this.id()}/history`,
    label: 'Historial',
    query: { environment: this.environmentName() },
  }));
  protected readonly name = computed(() => {
    const version = this.version.value();
    return version ? versionName(version, this.component.value()?.target) : '';
  });
  protected readonly heading = computed(() => {
    const component = this.component.value();
    if (!this.name()) return 'Versión';
    return component?.target === 'vercel' ? `${component.name} · ${this.name()}` : this.name();
  });
  protected readonly when = computed(() =>
    displayName(relativeTime(this.version.value()?.createdAt ?? new Date())),
  );
  protected readonly groups = computed(() => {
    const notes = this.version.value()?.notes;
    if (!notes) return [];
    const main = [
      { title: 'Novedades', notes: notes.features },
      { title: 'Arreglos', notes: notes.fixes },
    ].filter((group) => group.notes.length > 0);
    return main.length > 0 ? main : [{ title: 'Commits', notes: notes.others }];
  });
  protected readonly shortCommit = shortCommit;

  protected linkOf({ pullRequest, commit }: Note) {
    const repository = `https://github.com/${this.component.value()?.repository}`;
    return pullRequest ? `${repository}/pull/${pullRequest}` : `${repository}/commit/${commit}`;
  }

  protected open(version: Version) {
    this.release.set({
      name: this.name(),
      purpose: version.returnMethod === 'build' ? 'build' : 'return',
      request: { environment: this.environmentName(), returnTo: version.externalId },
    });
  }

  protected leave(operationId: string | undefined) {
    this.release.set(undefined);
    this.follow(operationId);
  }

  protected returned() {
    this.release.set(undefined);
    void this.component.load();
    void this.version.load();
  }
}
