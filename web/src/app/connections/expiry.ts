const DAY_MS = 86_400_000;
const WARN_DAYS = 14;

/** How long a token has left, when it is known to expire. */
export function expiryOf({ expiresAt }: { expiresAt?: string | null }, now = new Date()) {
  if (!expiresAt) return undefined;
  const days = Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / DAY_MS);
  if (days <= 0) return { kind: 'bad', left: '', label: 'Caducado' } as const;
  const left = `${days} ${days === 1 ? 'día' : 'días'}`;
  return {
    kind: days <= WARN_DAYS ? 'wait' : 'ok',
    left,
    label: `${days === 1 ? 'Queda' : 'Quedan'} ${left}`,
  } as const;
}
