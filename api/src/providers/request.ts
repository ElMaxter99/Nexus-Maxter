import type { z } from 'zod';
import { Problem } from '../http/problem';

const TIMEOUT_MS = 10_000;

export async function call(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Problem('providerRejected', { reason: 'unreachable' });
  }
}

export async function read<Schema extends z.ZodType>(
  response: Response,
  schema: Schema,
): Promise<z.infer<Schema>> {
  if (!response.ok) throw rejection(response);
  const result = schema.safeParse(await response.json().catch(() => undefined));
  if (!result.success) throw new Problem('providerRejected', { reason: 'unreachable' });
  return result.data;
}

export function rejection({ status, headers }: Response): Problem {
  const exhausted =
    status === 429 ||
    headers.get('x-ratelimit-remaining') === '0' ||
    (status === 403 && headers.has('retry-after'));
  if (exhausted) return new Problem('providerRejected', { reason: 'quota' });
  if (status === 401) return new Problem('providerRejected', { reason: 'credentials' });
  if (status === 403) return new Problem('providerRejected', { reason: 'permissions' });
  if (status === 404) return new Problem('providerRejected', { reason: 'missing' });
  return new Problem('providerRejected', { reason: 'unreachable' });
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export const basic = (user: string, password: string) => ({
  authorization: `Basic ${btoa(`${user}:${password}`)}`,
});
