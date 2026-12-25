import { inject, signal } from '@angular/core';
import { Api } from '../core/api';
import { Connection } from '../core/connection';
import { type FullComponent, lastCheck } from './project-details';

const FRESH_FOR = 2 * 60_000;
const AT_ONCE = 2;

/** Brings components up to date with their providers, a couple at a time. */
export class Refresher {
  private readonly api = inject(Api);
  private readonly connection = inject(Connection);
  readonly pending = signal<ReadonlySet<string>>(new Set());

  async refresh(ids: string[], onUpdate: (component: FullComponent) => void) {
    if (this.connection.away()) return;
    const queue = ids.filter((id) => !this.pending().has(id));
    this.pending.update((pending) => new Set([...pending, ...queue]));
    const work = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const current = id;
        try {
          onUpdate(await this.api.post<FullComponent>(`/components/${current}/refresh`));
        } catch {
          // The last known data stays on screen, with its date.
        }
        this.pending.update(
          (pending) => new Set([...pending].filter((other) => other !== current)),
        );
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  }
}

export function isStale(component: Parameters<typeof lastCheck>[0], now = Date.now()) {
  const checkedAt = lastCheck(component);
  return !checkedAt || now - new Date(checkedAt).getTime() > FRESH_FOR;
}
