import type { Stage } from '../domain/stages';

const PATIENCE_MS = 2 * 60_000;
const TIMEOUT_MS = 5_000;

export async function verifySite(
  url: string | null,
  stage: Stage | undefined,
  now: Date,
): Promise<'running' | 'succeeded' | 'failed'> {
  if (!url?.startsWith('https://') || (await responds(url))) return 'succeeded';
  const startedAt = stage?.startedAt ? Date.parse(stage.startedAt) : now.getTime();
  return now.getTime() - startedAt > PATIENCE_MS ? 'failed' : 'running';
}

async function responds(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    response.body?.cancel().catch(() => {});
    return response.status < 500;
  } catch {
    return false;
  }
}
