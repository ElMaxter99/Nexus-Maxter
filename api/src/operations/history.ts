import { and, eq } from 'drizzle-orm';
import { versions as createdVersions, operations, releaseNotes } from '../db/schema';
import { mentions, type ReleaseNotes } from '../domain/release-notes';
import { listVersions, type Version } from '../domain/versions';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { readToken } from './checks';
import { type EnvironmentName, getEnvironment, listReleases } from './components';
import type { Component, Environment } from './drivers/driver';
import { changesBetween } from './github';
import { retiredCommits } from './retired';

const PAGE_SIZE = 20;
const COMPARISONS_PER_REQUEST = 6;

type Notes = Map<string, ReleaseNotes>;

export type HistoryQuery = {
  environment: EnvironmentName;
  search?: string | undefined;
  before?: number | undefined;
};

export async function readHistory(
  services: Services,
  userId: string,
  componentId: string,
  { environment: name, search = '', before }: HistoryQuery,
) {
  const { component, environment, versions } = await readVersions(
    services,
    userId,
    componentId,
    name,
  );
  const older = versions.filter(({ number }) => before === undefined || number < before);
  const wanted = search ? older : older.slice(0, PAGE_SIZE);
  const { notes, failure } = await collectNotes(services, component, wanted);
  const matching = search
    ? older.filter((version) => mentions(notesOf(notes, version), nameOf(version), search))
    : older;
  const page = matching.slice(0, PAGE_SIZE);
  const [automatic, retired] = await Promise.all([
    readAutomatic(services, environment),
    retiredCommits(services, environment),
  ]);
  return {
    versions: page.map((version) => ({
      ...version,
      notes: notesOf(notes, version),
      automatic: automatic(version),
      retired: !version.active && retired.has(version.commit),
    })),
    next: matching.length > PAGE_SIZE ? (page.at(-1)?.number ?? null) : null,
    incomplete: wanted.some((version) => version.previousCommit && !notesOf(notes, version)),
    failure,
    checkedAt: environment.checkedAt,
  };
}

export async function readVersion(
  services: Services,
  userId: string,
  componentId: string,
  name: EnvironmentName,
  number: number,
) {
  const { component, releases, versions } = await readVersions(services, userId, componentId, name);
  // Going back to a version deploys it again with a newer number, but its old address still leads to it.
  const release = releases.find((candidate) => candidate.number === number);
  const version = versions.find(({ commit }) => commit === release?.commit);
  if (!version) throw new Problem('notFound');
  const { notes, failure } = await collectNotes(services, component, [version]);
  const { repository } = component;
  const { commit, previousCommit } = version;
  return {
    ...version,
    notes: notesOf(notes, version),
    failure,
    changesUrl: previousCommit
      ? `https://github.com/${repository}/compare/${previousCommit}...${commit}`
      : `https://github.com/${repository}/commit/${commit}`,
  };
}

async function readVersions(
  services: Services,
  userId: string,
  componentId: string,
  name: EnvironmentName,
) {
  const found = await getEnvironment(services, userId, componentId, name);
  const { component, environment } = found;
  const releases = await listReleases(services, environment);
  const versions = listVersions(
    component.target,
    releases,
    environment.deployedCommit,
    services.now(),
  );
  return { component, environment, releases, versions };
}

/** Those that Nexus created or deployed because they were scheduled. */
async function readAutomatic(
  { database }: Services,
  { userId, componentId, name }: Environment,
): Promise<(version: Pick<Version, 'externalId' | 'version'>) => boolean> {
  const [launched, created] = await Promise.all([
    database
      .select({ externalId: operations.externalId })
      .from(operations)
      .where(
        and(
          eq(operations.userId, userId),
          eq(operations.componentId, componentId),
          eq(operations.environment, name),
          eq(operations.trigger, 'schedule'),
        ),
      ),
    database
      .select({ tag: createdVersions.tag })
      .from(createdVersions)
      .where(
        and(
          eq(createdVersions.userId, userId),
          eq(createdVersions.componentId, componentId),
          eq(createdVersions.trigger, 'schedule'),
          eq(createdVersions.status, 'created'),
        ),
      ),
  ]);
  const ids = new Set(launched.map(({ externalId }) => externalId));
  const tags = new Set(created.map(({ tag }) => tag));
  return ({ externalId, version }) =>
    ids.has(externalId) || (version !== null && tags.has(version));
}

async function collectNotes(services: Services, component: Component, versions: Version[]) {
  const { database } = services;
  const rows = await database
    .select()
    .from(releaseNotes)
    .where(
      and(eq(releaseNotes.userId, component.userId), eq(releaseNotes.componentId, component.id)),
    );
  const notes: Notes = new Map(
    rows.map((row) => [keyOf(row.baseCommit, row.headCommit), row.notes]),
  );
  const missing = versions.flatMap(({ commit, previousCommit }) =>
    previousCommit && !notes.has(keyOf(previousCommit, commit))
      ? [{ baseCommit: previousCommit, headCommit: commit }]
      : [],
  );
  if (missing.length === 0) return { notes, failure: null };

  try {
    const token = await readToken(services, component);
    await Promise.all(
      missing.slice(0, COMPARISONS_PER_REQUEST).map(async (range) => {
        const { baseCommit, headCommit } = range;
        const found = await changesBetween(token, component.repository, baseCommit, headCommit);
        notes.set(keyOf(baseCommit, headCommit), found);
        await database
          .insert(releaseNotes)
          .values({ userId: component.userId, componentId: component.id, ...range, notes: found })
          .onConflictDoNothing();
      }),
    );
    return { notes, failure: null };
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return { notes, failure: error.details.reason ?? error.code };
  }
}

const keyOf = (base: string, head: string) => `${base}...${head}`;

const notesOf = (notes: Notes, { commit, previousCommit }: Version) =>
  (previousCommit && notes.get(keyOf(previousCommit, commit))) || null;

const nameOf = ({ version, number }: Version) => version ?? `n.º ${number}`;
