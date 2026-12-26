import { z } from 'zod';
import journal from '../../migrations/meta/_journal.json';
import { newestFirst, VERSION } from '../domain/nexus-versions';
import { type ReleaseNotes, readNotes } from '../domain/release-notes';
import { Problem } from '../http/problem';
import { changesBetween } from '../operations/github';
import { request } from '../providers/github';
import { read, rejection } from '../providers/request';
import { OFFICIAL_REPOSITORY } from './access';

export type Release = {
  version: string;
  definitive: boolean;
  publishedAt: string;
  notes: ReleaseNotes | null;
};

/** Anyone can read the official repository, also without a token. */
const ANONYMOUS = '';
const JOURNAL_PATH = 'api/migrations/meta/_journal.json';

const release = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  published_at: z.string().nullable(),
  body: z.string().nullish(),
});
const migrations = z.object({ entries: z.array(z.object({ tag: z.string() })) });

export const installedMigrations = journal.entries.map(({ tag }) => tag);

/** GitHub may not let the token of another account in, although the repository is public. */
export async function listReleases(token: string): Promise<{ token: string; releases: Release[] }> {
  const path = `/repos/${OFFICIAL_REPOSITORY}/releases?per_page=100`;
  let reader = token;
  let response = await request(token, 'GET', path);
  if ([401, 403, 404].includes(response.status)) {
    reader = ANONYMOUS;
    response = await request(ANONYMOUS, 'GET', path);
  }
  const found = await read(response, z.array(release));
  const published = new Map(
    found.flatMap(({ tag_name, draft, prerelease, published_at, body }) =>
      !draft && published_at && VERSION.test(tag_name)
        ? [
            [
              tag_name,
              {
                version: tag_name,
                definitive: !prerelease,
                publishedAt: published_at,
                notes: readNotes(body ?? ''),
              },
            ] as const,
          ]
        : [],
    ),
  );
  const releases = newestFirst([...published.keys()]).flatMap(
    (version) => published.get(version) ?? [],
  );
  return { token: reader, releases };
}

export async function listMigrations(token: string, ref: string): Promise<string[]> {
  const file = await readFile(token, JOURNAL_PATH, ref);
  const found = migrations.safeParse(parse(file));
  if (!found.success) throw new Problem('providerRejected', { reason: 'version' });
  return found.data.entries.map(({ tag }) => tag);
}

export async function changesIn(
  token: string,
  base: string,
  head: string,
): Promise<ReleaseNotes | null> {
  try {
    return await changesBetween(token, OFFICIAL_REPOSITORY, base, head);
  } catch (error) {
    if (error instanceof Problem && error.details.reason === 'missing') return null;
    throw error;
  }
}

export async function readFile(token: string, path: string, ref: string) {
  const response = await request(
    token,
    'GET',
    `/repos/${OFFICIAL_REPOSITORY}/contents/${path}?ref=${encodeURIComponent(ref)}`,
    undefined,
    'application/vnd.github.raw+json',
  );
  if (response.status === 404) return null;
  if (!response.ok) throw rejection(response);
  return response.text();
}

function parse(text: string | null): unknown {
  try {
    return JSON.parse(text ?? '');
  } catch {
    return null;
  }
}
