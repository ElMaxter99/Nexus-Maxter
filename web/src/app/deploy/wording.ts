import { ApiProblem } from '../core/api';
import { problemText } from '../core/text';
import type { Target } from '../ui/target-icon';
import type { CheckName, CheckStatus, EnvironmentName } from './deployment';

export const shortCommit = (commit: string) => commit.slice(0, 7);

type Named = { version: string | null; commit: string | null; number?: number | null };

export function versionName({ version, commit, number }: Named, target?: Target) {
  if (version) return version;
  if ((target === 'vercel' || target === 'render') && number) return `N.º ${number}`;
  return commit ? shortCommit(commit) : 'Sin versión';
}

export const inSentence = (name: string) => name.replace(/^N\.º/, 'la n.º');

export const environmentLabel = (name: EnvironmentName) => name.toUpperCase();

const checkTexts: Record<CheckName, Partial<Record<CheckStatus, string>>> = {
  ci: {
    passed: 'CI en verde',
    failed: 'CI con fallos',
    running: 'CI en curso',
    none: 'Sin CI',
    unknown: 'CI sin comprobar',
  },
  version: {
    passed: 'Versión disponible',
    failed: 'Versión no disponible',
    unknown: 'Versión sin comprobar',
  },
  workedInPre: { passed: 'Probada en PRE', failed: 'Sin probar en PRE' },
  server: {
    passed: 'Servidor conectado',
    failed: 'Servidor sin conexión',
    unknown: 'Servidor sin comprobar',
  },
};

export const checkText = (name: CheckName, status: CheckStatus) => checkTexts[name][status] ?? '';

const stageNames: Partial<Record<string, string>> = {
  build: 'Compilar',
  domain: 'Cambiar dominio',
  start: 'Arrancar servicio',
  verify: 'Comprobar web',
};

export const stageName = (name: string) => stageNames[name] ?? name;

export function deploymentProblem(error: unknown, provider: string) {
  if (!(error instanceof ApiProblem)) return problemText(error);
  if (error.code === 'checksFailed') return 'Hay comprobaciones sin pasar';
  if (error.code === 'deploymentInProgress') return 'Ya hay otro despliegue en curso';
  if (error.code !== 'providerRejected') return problemText(error);
  const reasons: Partial<Record<string, string>> = {
    credentials: `${provider} rechaza el acceso`,
    permissions: `${provider} no da permiso`,
    quota: `${provider} ha llegado a su límite`,
    unreachable: `${provider} no responde`,
    version: `${provider} no encuentra la versión`,
    workflow: 'GitHub no admite ese workflow',
  };
  return reasons[error.details.reason ?? ''] ?? `${provider} rechaza el despliegue`;
}

export function duration(from: string | null, to: string | null, now: number) {
  if (!from) return '';
  const seconds = secondsBetween(from, to, now);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function longDuration(from: string, to: string | null, now: number) {
  const seconds = secondsBetween(from, to, now);
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(minutes ? 2 : 1, '0');
  return minutes ? `${minutes} min ${rest} s` : `${rest} s`;
}

const secondsBetween = (from: string, to: string | null, now: number) =>
  Math.max(0, Math.round(((to ? Date.parse(to) : now) - Date.parse(from)) / 1000));

const clock = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' });
export const clockTime = (moment: number) => clock.format(moment);
