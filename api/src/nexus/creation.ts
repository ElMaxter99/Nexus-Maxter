import { z } from 'zod';
import type { ScheduleLevel } from '../db/schema';
import { localDate } from '../domain/calendar';
import { addToChangelog } from '../domain/changelog';
import { isReversible, nextVersions, onlyAdds } from '../domain/nexus-versions';
import { describeNotes, type ReleaseNotes } from '../domain/release-notes';
import { Problem } from '../http/problem';
import { changesBetween } from '../operations/github';
import { branchHead, readPackage, request } from '../providers/github';
import { commitFiles } from '../providers/github-setup';
import { commitVersion, readChangelog, updateRefs } from '../providers/github-versions';
import { read, rejection } from '../providers/request';
import type { Services } from '../services';
import { BRANCH, isOfficial, OFFICIAL_REPOSITORY, requireAccess } from './access';
import { checkCi } from './ci';
import { installedMigrations, listMigrations, listReleases, readFile } from './releases';

const HEAD = `refs/heads/${BRANCH}`;
const RELEASES = `/repos/${OFFICIAL_REPOSITORY}/releases`;
const SQL_AT_ONCE = 20;
const PUBLISH_ATTEMPTS = 3;

export async function prepareVersion(services: Services) {
  const token = await officialToken(services, 'read');
  const [commit, { releases }] = await Promise.all([
    branchHead(token, OFFICIAL_REPOSITORY, BRANCH),
    listReleases(token),
  ]);
  if (!commit) throw new Problem('repositoryNotReady');
  const last = releases[0]?.version ?? null;
  const [manifest, ci, taken, notes, before, after, changelog] = await Promise.all([
    readPackage(token, OFFICIAL_REPOSITORY, '', commit),
    checkCi(token, commit),
    listVersionTags(token),
    last ? changesBetween(token, OFFICIAL_REPOSITORY, last, commit) : null,
    last ? listMigrations(token, last) : installedMigrations,
    listMigrations(token, commit),
    readChangelog(token, OFFICIAL_REPOSITORY, { commit }),
  ]);
  if (!manifest?.version) throw new Problem('repositoryNotReady');
  const added = after.filter((tag) => !before.includes(tag));
  const compatible = await areCompatible(token, commit, added);
  const written = `v${manifest.version}`;
  const date = localDate(services.now());
  const entryOf = (version: string) => {
    const entry = notes && addToChangelog(changelog.content, { version, date, notes });
    return entry && { path: changelog.path, text: entry.text };
  };
  return {
    commit,
    written,
    last,
    notes,
    ci,
    migrations: added.length,
    versions: nextVersions(last, written).map((next) => ({
      ...next,
      changelog: entryOf(next.version),
      free: !taken.includes(next.version),
      compatible: compatible || next.increment === 'major',
    })),
  };
}

type Draft = Awaited<ReturnType<typeof prepareVersion>>;

export function hasChanges({ notes }: Draft) {
  if (!notes) return true;
  return notes.features.length + notes.fixes.length + notes.others.length > 0;
}

/** The big ones are never chosen without somebody looking at them. */
export function chooseVersion({ notes, last, versions }: Draft, level: ScheduleLevel) {
  const suggested = notes?.features.length ? 'minor' : 'patch';
  const wanted = level === 'recommended' ? suggested : level;
  const chosen = versions.find(({ increment }) => increment === wanted);
  const isSmall = chosen?.compatible && (!last || isReversible(last, chosen.version));
  return isSmall ? { ...chosen, big: false } : { ...versions.at(-1), big: true };
}

export const versionRequest = z.object({
  version: z.string().max(20),
  commit: z.string().regex(/^[0-9a-f]{7,64}$/),
});

export async function createVersion(
  services: Services,
  { version, commit }: z.infer<typeof versionRequest>,
) {
  await releaseVersion(services, { version, commit }, await prepareVersion(services));
}

export async function releaseVersion(
  services: Services,
  { version, commit }: z.infer<typeof versionRequest>,
  draft: Draft,
) {
  if (draft.commit !== commit) throw new Problem('repositoryChanged');
  const chosen = draft.versions.find((next) => next.version === version);
  if (!chosen?.free || !chosen.compatible || draft.ci !== 'passed') {
    throw new Problem('checksFailed');
  }
  const token = await officialToken(services, 'write');
  const others = await changelogFiles(services, token, { version, commit }, draft.notes);
  const message = `Versión ${version.slice(1)}`;
  const released =
    draft.written === version
      ? others.length > 0
        ? await commitFiles(token, OFFICIAL_REPOSITORY, commit, message, others)
        : commit
      : await commitVersion(token, OFFICIAL_REPOSITORY, {
          parent: commit,
          version: version.slice(1),
          message,
          others,
        });
  const release = await draftRelease(token, version, draft.notes);
  const moved = await updateRefs(token, OFFICIAL_REPOSITORY, [
    { name: HEAD, before: commit, after: released },
    { name: `refs/tags/${version}`, before: null, after: released },
  ]);
  if (!moved) {
    await request(token, 'DELETE', release);
    throw new Problem('repositoryChanged');
  }
  await publish(token, release);
}

async function changelogFiles(
  services: Services,
  token: string,
  { version, commit }: z.infer<typeof versionRequest>,
  notes: ReleaseNotes | null,
) {
  if (!notes) return [];
  const { path, content } = await readChangelog(token, OFFICIAL_REPOSITORY, { commit });
  const entry = addToChangelog(content, { version, date: localDate(services.now()), notes });
  return entry ? [{ path, content: entry.content }] : [];
}

/** Written before the tag, so that a failure here leaves nothing half done. */
async function draftRelease(token: string, version: string, notes: ReleaseNotes | null) {
  const { id } = await read(
    await request(token, 'POST', RELEASES, {
      tag_name: version,
      name: version,
      body: describeNotes(notes),
      draft: true,
      prerelease: true,
    }),
    z.object({ id: z.number() }),
  );
  return `${RELEASES}/${id}`;
}

/** It stays as a trial until the workflow has it working in the official installation. */
async function publish(token: string, release: string) {
  for (let attempt = 1; ; attempt++) {
    const response = await request(token, 'PATCH', release, { draft: false });
    if (response.ok) return;
    if (attempt === PUBLISH_ATTEMPTS) throw rejection(response);
  }
}

async function officialToken(services: Services, contents: 'read' | 'write') {
  if (!isOfficial(services)) throw new Problem('notSupported');
  return (await requireAccess(services, { contents, actions: 'read', pull_requests: 'read' }))
    .token;
}

async function listVersionTags(token: string) {
  const refs = await read(
    await request(token, 'GET', `/repos/${OFFICIAL_REPOSITORY}/git/matching-refs/tags/v`),
    z.array(z.object({ ref: z.string() })),
  );
  return refs.map(({ ref }) => ref.replace('refs/tags/', ''));
}

async function areCompatible(token: string, commit: string, tags: string[]) {
  if (tags.length > SQL_AT_ONCE) return false;
  const files = await Promise.all(
    tags.map((tag) => readFile(token, `api/migrations/${tag}.sql`, commit)),
  );
  return files.every((file) => file !== null && onlyAdds(file));
}
