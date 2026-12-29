import { isNewer, isReversible } from '../domain/nexus-versions';
import type { ReleaseNotes } from '../domain/release-notes';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { BRANCH, findAccess, isOfficial, type Obstacle } from './access';
import {
  changesIn,
  installedMigrations,
  listMigrations,
  listReleases,
  type Release,
} from './releases';
import { type Deployments, listDeployments } from './runs';
import { automaticVersions } from './schedule-runs';

type Previous = { version: string; installedAt: string; notes: ReleaseNotes | null };

type Known = {
  definitive: boolean;
  installedAt: string | null;
  available: Awaited<ReturnType<typeof describeAvailable>> | null;
  previous: Previous | null;
  unreleased: ReleaseNotes | null;
  versions: (Omit<Release, 'definitive'> & { automatic: boolean })[];
};

export type NexusStatus = {
  version: string;
  repository: string | null;
  official: boolean;
  obstacle: Obstacle | 'unavailable' | null;
  accessUrl?: string;
} & Known;

const unknown: Known = {
  definitive: false,
  installedAt: null,
  available: null,
  previous: null,
  unreleased: null,
  versions: [],
};

export async function describeNexus(services: Services): Promise<NexusStatus> {
  const official = isOfficial(services);
  const place = { ...services.release, official };
  try {
    const access = await findAccess(services, {
      actions: 'read',
      contents: 'read',
      pull_requests: 'read',
    });
    if ('obstacle' in access) return { ...place, ...unknown, ...access };
    const { version } = services.release;
    const [deployments, { token, releases }] = await Promise.all([
      listDeployments(access),
      listReleases(access.token),
    ]);
    const next = releases.find(({ definitive }) => official || definitive);
    const last = releases[0];
    const before = previousTo(version, deployments);
    const [available, notes, unreleased, automatic] = await Promise.all([
      next && isNewer(next.version, version) ? describeAvailable(token, version, next) : null,
      before && changesIn(token, before.version, version),
      official && last ? changesIn(token, last.version, BRANCH) : null,
      automaticVersions(services),
    ]);
    return {
      ...place,
      obstacle: null,
      definitive: releases.some((found) => found.version === version && found.definitive),
      installedAt: installationOf(version, deployments)?.finishedAt ?? null,
      available,
      previous: before && { ...before, notes },
      unreleased,
      versions: releases
        .filter(({ definitive, version: found }) => official || definitive || found === version)
        .map(({ version, publishedAt, notes }) => ({
          version,
          publishedAt,
          notes,
          automatic: automatic.has(version),
        })),
    };
  } catch (error) {
    if (!(error instanceof Problem) || error.code !== 'providerRejected') throw error;
    return { ...place, ...unknown, obstacle: 'unavailable' };
  }
}

/** Only what the notice of a new version needs, because every page asks for it. */
export async function findNewVersion(services: Services): Promise<string | null> {
  try {
    const access = await findAccess(services, { contents: 'read' });
    if ('obstacle' in access) return null;
    const { releases } = await listReleases(access.token);
    const next = releases.find(({ definitive }) => definitive || isOfficial(services));
    return next && isNewer(next.version, services.release.version) ? next.version : null;
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return null;
  }
}

async function describeAvailable(
  token: string,
  from: string,
  { version, publishedAt }: { version: string; publishedAt: string },
) {
  const [notes, migrations] = await Promise.all([
    changesIn(token, from, version),
    listMigrations(token, version),
  ]);
  return {
    version,
    publishedAt,
    notes,
    migrations: migrations.filter((tag) => !installedMigrations.includes(tag)).length,
    reversible: isReversible(from, version),
  };
}

const installationOf = (version: string, deployments: Deployments) =>
  deployments.find((run) => run.outcome === 'succeeded' && run.version === version);

/** The version that was installed when a deployment started. */
export function replacedBy(id: string, deployments: Deployments) {
  const position = deployments.findIndex((run) => run.id === id);
  return deployments
    .slice(position + 1)
    .find(({ outcome, version }) => outcome === 'succeeded' && version)?.version;
}

export function previousTo(
  version: string,
  deployments: Deployments,
): { version: string; installedAt: string } | null {
  for (const run of deployments) {
    if (run.outcome !== 'succeeded' || !run.version) continue;
    if (isNewer(version, run.version) && isReversible(version, run.version)) {
      return { version: run.version, installedAt: run.finishedAt };
    }
  }
  return null;
}
