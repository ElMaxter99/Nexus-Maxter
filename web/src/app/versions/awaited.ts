import { type RunReason, reasonName } from '../schedules/run';

export type Awaited = {
  status: 'waiting' | 'creating' | 'created' | 'failed';
  reason: RunReason | null;
  commit: string;
  createdAt: string;
};
export type AwaitedNexus = Awaited & {
  version: string;
  deploy: boolean;
  deploymentId: string | null;
};
export type AwaitedVersion = Awaited & { versionId: string; tag: string; deployPre: boolean };

export const AWAITED_EVERY = 5_000;

export const isPending = (awaited: Awaited | null | undefined) =>
  awaited?.status === 'waiting' || awaited?.status === 'creating';

const whys: Partial<Record<RunReason, string>> = {
  ciFailed: 'la CI ha fallado',
  ciRunning: 'la CI no ha terminado',
  deploymentInProgress: 'hay otro despliegue en curso',
  taken: 'el tag ya existe',
  unavailable: 'GitHub no responde',
};

/** Why it was not created, while it still says something about what is on screen. */
export function failureText(
  awaited: Awaited | null | undefined,
  name: string,
  now: { commit: string; ci: string | undefined },
) {
  if (awaited?.status !== 'failed' || !awaited.reason || awaited.reason === 'moved') {
    return undefined;
  }
  const { reason, commit } = awaited;
  if (commit !== now.commit || (reason === 'ciFailed' && now.ci !== 'failed')) return undefined;
  return `${name} no se ha creado: ${whys[reason] ?? reasonName(reason)}`;
}

export const hasMoved = (awaited: Awaited | null | undefined) =>
  awaited?.status === 'failed' && awaited.reason === 'moved';
