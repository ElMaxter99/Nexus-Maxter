import { z } from 'zod';
import { Problem } from '../http/problem';
import { bearer, call, read, rejection } from './request';

export async function listPackages(account: string): Promise<string[]> {
  const response = await call(
    `https://registry.npmjs.org/-/org/${encodeURIComponent(account)}/package`,
  );
  if (response.status === 404) throw new Problem('notFound');
  return Object.keys(await read(response, z.record(z.string(), z.string())));
}

const manifest = z.object({
  name: z.string(),
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).optional(),
  gitHead: z.string().optional(),
  _npmUser: z.object({ trustedPublisher: z.object({ id: z.string() }).optional() }).optional(),
  repository: z
    .union([z.string(), z.object({ url: z.string(), directory: z.string().optional() })])
    .optional(),
});

/** npm keeps the name with it while the first version waits for approval. */
const PLACEHOLDER = '0.0.0-stage';

/** A first version that is a prerelease goes out as next, and latest can stay without a release. */
export async function readLatest(name: string) {
  const latest = await readRelease(name, 'latest');
  const release = latest ?? (await readRelease(name, 'next'));
  if (!release) throw new Problem('notFound');
  return release;
}

async function readRelease(name: string, tag: 'latest' | 'next') {
  const response = await call(`${packageUrl(name)}/${tag}`);
  if (response.status === 404) return null;
  const {
    version,
    gitHead,
    repository,
    dependencies = {},
    _npmUser: publisher,
  } = await read(response, manifest);
  if (version === PLACEHOLDER) return null;
  const { url, directory = '' } =
    typeof repository === 'string' ? { url: repository } : (repository ?? { url: '' });
  const [, onGitHub] = /github(?:\.com[/:]|:)([^/]+\/[^/#]+?)(?:\.git)?(?:#.*)?$/.exec(url) ?? [];
  return {
    version,
    commit: gitHead ?? null,
    repository: onGitHub ?? null,
    directory,
    dependencies,
    trusted: publisher?.trustedPublisher?.id === 'github',
  };
}

export async function isPublished(name: string, version: string): Promise<boolean> {
  const response = await call(`${packageUrl(name)}/${encodeURIComponent(version)}`);
  if (response.status === 404) return false;
  if (!response.ok) throw rejection(response);
  return true;
}

export async function acceptsKey(key: string): Promise<boolean> {
  const response = await call('https://registry.npmjs.org/-/whoami', { headers: bearer(key) });
  if (response.status === 401 || response.status === 403) return false;
  if (!response.ok) throw rejection(response);
  return true;
}

const packageUrl = (name: string) => `https://registry.npmjs.org/${name.replace('/', '%2f')}`;
