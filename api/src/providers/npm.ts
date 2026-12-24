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
