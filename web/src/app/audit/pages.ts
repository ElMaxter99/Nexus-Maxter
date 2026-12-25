import { DestroyRef, effect, inject, type Signal, signal } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { Connection } from '../core/connection';
import { SessionStore } from '../core/session';

const LARGEST_PAGE = 200;

type Query = Record<string, string | undefined>;
type Entries<Entry> = { entries: Entry[] };

/** Reads a long list in parts, and starts over when what is asked for changes. */
export function createPages<Page extends Entries<{ id: string }>>(
  path: string,
  query: Signal<Query>,
) {
  type Entry = Page['entries'][number];
  const api = inject(Api);
  const session = inject(SessionStore);
  const value = signal<Page | undefined>(undefined);
  const failure = signal<unknown>(undefined);
  const loading = signal(true);
  let latest = 0;

  const read = (query: Query) => {
    const asked = Object.entries(query).filter((entry): entry is [string, string] =>
      Boolean(entry[1]),
    );
    return api.get<Page>(`${path}?${new URLSearchParams(asked)}`);
  };

  async function attempt(run: (isLatest: () => boolean) => Promise<void>) {
    latest += 1;
    const turn = latest;
    const isLatest = () => turn === latest;
    loading.set(true);
    try {
      await run(isLatest);
      if (isLatest()) failure.set(undefined);
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await session.forget();
      else if (isLatest()) failure.set(error);
    } finally {
      if (isLatest()) loading.set(false);
    }
  }

  const load = (asked = query()) =>
    attempt(async (isLatest) => {
      const page = await read(asked);
      if (isLatest()) value.set(page);
    });

  const more = () =>
    attempt(async (isLatest) => {
      const current = value();
      const last = current?.entries.at(-1);
      if (!current || !last) return;
      const { entries } = await read({ ...query(), before: last.id });
      if (isLatest()) value.set({ ...current, entries: [...current.entries, ...entries] });
    });

  async function readAll(): Promise<Entry[]> {
    const all: Entry[] = [];
    let page: Page;
    do {
      page = await read({ ...query(), limit: String(LARGEST_PAGE), before: all.at(-1)?.id });
      all.push(...page.entries);
    } while (page.entries.length === LARGEST_PAGE);
    return all;
  }

  effect(() => void load(query()));

  const failed = () => failure() !== undefined;
  const unregister = inject(Connection).register({
    load: async () => {
      if (failed()) await load();
    },
    failed,
  });
  inject(DestroyRef).onDestroy(unregister);

  return {
    value: value.asReadonly(),
    failure: failure.asReadonly(),
    loading: loading.asReadonly(),
    load,
    more,
    readAll,
  };
}
