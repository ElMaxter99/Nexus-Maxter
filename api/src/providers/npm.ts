import { z } from 'zod';
import { Problem } from '../http/problem';
import { call, read } from './request';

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
  repository: z
    .union([z.string(), z.object({ url: z.string(), directory: z.string().optional() })])
    .optional(),
});

export async function readLatest(name: string) {
  const response = await call(`https://registry.npmjs.org/${name.replace('/', '%2f')}/latest`);
  if (response.status === 404) throw new Problem('notFound');
  const { version, gitHead, repository, dependencies = {} } = await read(response, manifest);
  const { url, directory = '' } =
    typeof repository === 'string' ? { url: repository } : (repository ?? { url: '' });
  const [, onGitHub] = /github(?:\.com[/:]|:)([^/]+\/[^/#]+?)(?:\.git)?(?:#.*)?$/.exec(url) ?? [];
  return {
    version,
    commit: gitHead ?? null,
    repository: onGitHub ?? null,
    directory,
    dependencies,
  };
}
