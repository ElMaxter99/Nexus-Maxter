import { ApiProblem, type ProblemCode } from '../core/api';
import { problemText } from '../core/text';
import type { ReleaseNotes, StageStatus } from '../deploy/deployment';
import type { IconName } from '../ui/icons';

export type Available = {
  version: string;
  publishedAt: string;
  notes: ReleaseNotes | null;
  migrations: number;
  reversible: boolean;
};

export type NexusStatus = {
  version: string;
  repository: string | null;
  official: boolean;
  obstacle: 'repository' | 'integration' | 'access' | 'unavailable' | null;
  accessUrl?: string;
  definitive: boolean;
  installedAt: string | null;
  running: string | null;
  available: Available | null;
  previous: { version: string; installedAt: string; notes: ReleaseNotes | null } | null;
  unreleased: ReleaseNotes | null;
  versions: PublishedVersion[];
};

export type PublishedVersion = {
  version: string;
  publishedAt: string;
  notes: ReleaseNotes | null;
  automatic: boolean;
};

export type Increment = 'patch' | 'minor' | 'major';

export type NextVersion = {
  commit: string;
  last: string | null;
  notes: ReleaseNotes | null;
  ci: 'passed' | 'failed' | 'running' | 'none';
  migrations: number;
  versions: { increment: Increment; version: string; free: boolean; compatible: boolean }[];
};

export type CreatedVersion = {
  version: string;
  deployment?: { id: string };
  problem?: { code: ProblemCode; details: ApiProblem['details'] };
};

export type PhaseName = 'create' | 'check' | 'prepare' | 'database' | 'publish' | 'verify';
export type Phase = { name: PhaseName; status: StageStatus };

export type NexusDeployment = {
  id: string;
  version: string | null;
  from: string | null;
  status: 'running' | 'succeeded' | 'failed' | 'cancelled';
  phases: Phase[];
  reason: 'token' | null;
  returned: boolean;
  startedAt: string;
  finishedAt: string | null;
  url: string;
};

export const waitingPhases: Phase[] = (
  ['check', 'prepare', 'database', 'publish', 'verify'] as const
).map((name) => ({ name, status: 'waiting' }));

export function changesOf(notes: ReleaseNotes | null) {
  const { features = [], fixes = [], others = [] } = notes ?? {};
  return [
    ...features.map((note) => ({ ...note, kind: 'Función' })),
    ...fixes.map((note) => ({ ...note, kind: 'Arreglo' })),
    ...others.map((note) => ({ ...note, kind: 'Cambio' })),
  ];
}

export const isOlder = (version: string, than: string) =>
  version.localeCompare(than, 'en', { numeric: true }) < 0;

export type VersionRow = PublishedVersion & {
  changes: number;
  badge?: { kind: 'ok' | 'new' | 'off'; icon?: IconName; text: string };
};

export function rowsOf({ versions, version: installed, official }: NexusStatus): VersionRow[] {
  const badgeOf = ({ version, automatic }: PublishedVersion): VersionRow['badge'] => {
    if (version === installed) return { kind: 'ok', text: 'Instalada' };
    if (isOlder(installed, version)) {
      return { kind: 'new', text: official ? 'Sin desplegar' : 'Nueva' };
    }
    return automatic ? { kind: 'off', icon: 'clock', text: 'Automática' } : undefined;
  };
  return versions.map((published) => ({
    ...published,
    changes: changesOf(published.notes).length,
    badge: badgeOf(published),
  }));
}

export const nexusProblem = (error: unknown) => {
  const code = error instanceof ApiProblem ? error.code : undefined;
  if (code === 'deploymentInProgress') return 'Ya hay otro despliegue en curso';
  if (code === 'checksFailed') return 'Hay comprobaciones sin pasar';
  if (code === 'notSupported') return 'Esa versión ya no se puede instalar';
  if (error instanceof ApiProblem && error.details.reason === 'workflow') {
    return 'Falta actualizar el workflow del repositorio';
  }
  return problemText(error, 'GitHub');
};
