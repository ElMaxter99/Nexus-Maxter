import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { SessionStore } from '../core/session';
import { Icon } from '../ui/icon';
import type { StageStatus } from './deployment';
import { poll } from './poll';

type Line = { text: string; failed: boolean };

const REFRESH_EVERY = 8_000;

@Component({
  selector: 'nx-stage-log',
  imports: [Icon],
  template: `
    @if (lines(); as found) {
      @if (found.length > 0) {
        <div class="log" role="log" aria-label="Registro" tabindex="0">
          @for (line of found; track $index) {
            <div [class.failed]="line.failed">
              <span aria-hidden="true">{{ $index + 1 }}</span>
              <span>{{ line.text }}</span>
            </div>
          }
        </div>
      } @else {
        <div class="card">
          <div class="empty small">
            <span class="emblem accent"><nx-icon name="git" [size]="32" /></span>
            <h2>Registro no disponible</h2>
            @if (url(); as link) {
              <a class="button" [href]="link" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Ver en {{ provider() }}
              </a>
            }
          </div>
        </div>
      }
    } @else {
      <span class="skeleton block" aria-label="Cargando"></span>
    }
  `,
})
export class StageLog {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  readonly operationId = input.required<string>();
  readonly stageId = input.required<string>();
  readonly status = input.required<StageStatus>();
  readonly url = input<string | null>();
  readonly provider = input.required<string>();
  protected readonly lines = signal<Line[] | undefined>(undefined);
  private readonly path = computed(
    () => `/operations/${this.operationId()}/log?stage=${encodeURIComponent(this.stageId())}`,
  );
  private readonly watch = poll(
    () => this.read(),
    () => (this.status() === 'running' ? REFRESH_EVERY : null),
  );

  constructor() {
    effect(() => {
      this.path();
      this.status();
      untracked(() => {
        this.lines.set(undefined);
        void this.read().then(this.watch);
      });
    });
  }

  private async read() {
    const path = this.path();
    try {
      const { lines } = await this.api.get<{ lines: Line[] | null }>(path);
      if (path === this.path()) this.lines.set(lines ?? []);
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else if (path === this.path() && !this.lines()) this.lines.set([]);
    }
  }
}
