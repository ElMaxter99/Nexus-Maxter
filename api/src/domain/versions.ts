import type { operationMethods, targets } from '../db/schema';

export type ReturnMethod = Exclude<(typeof operationMethods)[number], 'promote'>;

export type Release = {
  externalId: string;
  number: number;
  version: string | null;
  commit: string;
  title: string;
  url: string | null;
  createdAt: Date;
};

export type Version = Release & {
  active: boolean;
  expired: boolean;
  previousCommit: string | null;
  returnMethod: ReturnMethod | null;
};

type Target = (typeof targets)[number];

const DAY_MS = 24 * 60 * 60_000;
const VERCEL_KEEPS_DAYS = 30;
const VERCEL_KEEPS_LAST = 3;
const RENDER_KEEPS_LAST = 5;
export const RENDER_FREE_KEEPS_DAYS = 7;

export function listVersions(
  target: Target,
  releases: Release[],
  activeCommit: string | null,
  now: Date,
  { renderFree = false }: { renderFree?: boolean } = {},
): Version[] {
  const oldestFirst = [...releases].sort((one, other) => one.number - other.number);
  const previous = new Map<string, string | null>();
  const latest = new Map<string, Release>();
  let last: string | null = null;
  for (const release of oldestFirst) {
    if (!previous.has(release.commit)) {
      previous.set(release.commit, last);
      last = release.commit;
    }
    latest.set(release.commit, release);
  }

  const newestFirst = [...latest.values()].sort((one, other) => other.number - one.number);
  const activeAt = newestFirst.findIndex(({ commit }) => commit === activeCommit);
  return newestFirst.map((release, index) => {
    const days = (now.getTime() - release.createdAt.getTime()) / DAY_MS;
    const active = index === activeAt;
    const expired =
      target === 'vercel' && !active && index >= VERCEL_KEEPS_LAST && days > VERCEL_KEEPS_DAYS;
    const instant = {
      vercel: activeAt === 0 && index === 1,
      render:
        activeAt >= 0 &&
        index <= RENDER_KEEPS_LAST &&
        (!renderFree || days <= RENDER_FREE_KEEPS_DAYS),
    };
    let returnMethod: ReturnMethod | null = null;
    if (!active) {
      if (target === 'server') returnMethod = 'workflow';
      if (target === 'vercel') returnMethod = instant.vercel ? 'instant' : 'build';
      if (target === 'render') returnMethod = instant.render ? 'instant' : 'build';
    }
    return {
      ...release,
      active,
      expired,
      previousCommit: previous.get(release.commit) ?? null,
      returnMethod,
    };
  });
}
