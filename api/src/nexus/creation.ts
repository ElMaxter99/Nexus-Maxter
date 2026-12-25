import { z } from 'zod';
import { nextVersions, onlyAdds } from '../domain/nexus-versions';
import type { Note, ReleaseNotes } from '../domain/release-notes';
import { Problem } from '../http/problem';
import type { ChecksState } from '../operations/github';
import { branchHead, readPackage, request } from '../providers/github';
import { commitVersion, updateRefs } from '../providers/github-versions';
import { read, rejection } from '../providers/request';
import type { Services } from '../services';
import { BRANCH, isOfficial, OFFICIAL_REPOSITORY, requireAccess } from './access';
import { changesIn, installedMigrations, listMigrations, listReleases, readFile } from './releases';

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
  const [manifest, ci, taken, notes, before, after] = await Promise.all([
    readPackage(token, OFFICIAL_REPOSITORY, '', commit),
    checkCi(token, commit),
    listVersionTags(token),
    last ? changesIn(token, last, commit) : null,
    last ? listMigrations(token, last) : installedMigrations,
    listMigrations(token, commit),
  ]);
  if (!manifest?.version) throw new Problem('repositoryNotReady');
  const added = after.filter((tag) => !before.includes(tag));
  const compatible = await areCompatible(token, commit, added);
  const written = `v${manifest.version}`;
  return {
    commit,
    written,
    last,
    notes,
    ci,
    migrations: added.length,
    versions: nextVersions(last, written).map((next) => ({
      ...next,
      free: !taken.includes(next.version),
      compatible: compatible || next.increment === 'major',
    })),
  };
}

export const versionRequest = z.object({
  version: z.string().max(20),
  commit: z.string().regex(/^[0-9a-f]{7,64}$/),
});

export async function createVersion(
  services: Services,
  { version, commit }: z.infer<typeof versionRequest>,
) {
  const draft = await prepareVersion(services);
  if (draft.commit !== commit) throw new Problem('repositoryChanged');
  const chosen = draft.versions.find((next) => next.version === version);
  if (!chosen?.free || !chosen.compatible || draft.ci !== 'passed') {
    throw new Problem('checksFailed');
  }
  const token = await officialToken(services, 'write');
  const released =
    draft.written === version
      ? commit
      : await commitVersion(token, OFFICIAL_REPOSITORY, {
          parent: commit,
          version: version.slice(1),
          message: `Versión ${version.slice(1)}`,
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

export function describeNotes(notes: ReleaseNotes | null) {
  const section = (title: string, found: Note[]) =>
    found.length > 0
      ? [
          `## ${title}\n\n${found
            .map(({ title, pullRequest }) => `- ${title}${pullRequest ? ` (#${pullRequest})` : ''}`)
            .join('\n')}`,
        ]
      : [];
  return notes
    ? [...section('Funciones', notes.features), ...section('Arreglos', notes.fixes)].join('\n\n')
    : '';
}

async function officialToken(services: Services, contents: 'read' | 'write') {
  if (!isOfficial(services)) throw new Problem('notSupported');
  return (await requireAccess(services, { contents, actions: 'read' })).token;
}

async function checkCi(token: string, commit: string): Promise<ChecksState> {
  const query = `head_sha=${commit}&branch=${BRANCH}&event=push&per_page=1`;
  const { workflow_runs } = await read(
    await request(
      token,
      'GET',
      `/repos/${OFFICIAL_REPOSITORY}/actions/workflows/ci.yml/runs?${query}`,
    ),
    z.object({
      workflow_runs: z.array(
        z.object({ status: z.string().nullable(), conclusion: z.string().nullable() }),
      ),
    }),
  );
  const [run] = workflow_runs;
  if (run?.status !== 'completed') return 'running';
  return run.conclusion === 'success' ? 'passed' : 'failed';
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
