import { startOf } from '../audit/filters';
import { displayName, relativeTime } from '../core/text';
import { groupByWeek, isThisWeek } from '../core/weeks';
import type { DotStatus } from '../deploy/dot';
import type { Action, BadgeText } from '../schedules/schedule';
import { type NexusRun, reasonName } from './schedule';

export type JourneyStep = {
  kind:
    | 'created'
    | 'published'
    | 'deploying'
    | 'deployed'
    | 'failed'
    | 'skipped'
    | 'returned'
    | 'replaced'
    | 'planned'
    | 'ran';
  at: string;
  /** Without it, Nexus does not know how it was done. */
  scheduled: boolean | null;
  author: string | null;
  other: string | null;
  deploymentId: string | null;
  runId: string | null;
  reason: NexusRun['reason'];
  returned: boolean;
};

type State =
  | 'installed'
  | 'deployed'
  | 'retired'
  | 'pending'
  | 'deploying'
  | 'failed'
  | 'replaced'
  | 'creating'
  | 'review'
  | 'skipped'
  | 'unchanged';

export type Journey = {
  state: State;
  created: JourneyStep | null;
  deployed: JourneyStep | null;
  failure: JourneyStep | null;
  planned: JourneyStep | null;
};

/** A version, or a run that ended in none. */
export type HistoryEntry = Journey & {
  id: string;
  version: string | null;
  action: Action | null;
};

export type NexusHistory = { official: boolean; entries: HistoryEntry[] };

export const howNames = {
  all: 'Todo',
  hand: 'A mano',
  scheduled: 'Programado',
  mixed: 'Mixto',
} as const;
export type How = keyof typeof howNames;

export const stateNames = {
  deployed: 'Desplegada',
  pending: 'Sin desplegar',
  failed: 'Fallida',
  replaced: 'Sustituida',
  unchanged: 'Sin cambios',
} as const;
type StateFilter = keyof typeof stateNames;

const statesOf: Record<StateFilter, readonly State[]> = {
  deployed: ['installed', 'deployed', 'retired'],
  pending: ['pending', 'deploying', 'creating', 'review', 'skipped'],
  failed: ['failed'],
  replaced: ['replaced'],
  unchanged: ['unchanged'],
};

export type HistoryFilters = { how?: string; state?: string; period?: string };

const dateOf = ({ deployed, failure, created }: Journey) =>
  (deployed ?? failure ?? created)?.at ?? '';

function howOf({ created, deployed, planned }: Journey): How | undefined {
  const ways = [created, deployed ?? planned].flatMap((step) => step?.scheduled ?? []);
  if (!ways.length) return undefined;
  if (ways.every(Boolean)) return 'scheduled';
  return ways.some(Boolean) ? 'mixed' : 'hand';
}

/** What found nothing new only shows up when somebody asks for it. */
export function filterHistory(
  entries: HistoryEntry[],
  { how, state, period }: HistoryFilters,
  now = new Date(),
) {
  const states = state && state in statesOf ? statesOf[state as StateFilter] : undefined;
  const since = startOf(period, now).getTime();
  return entries.filter(
    (entry) =>
      (states ? states.includes(entry.state) : entry.state !== 'unchanged') &&
      (!how || how === 'all' || !(how in howNames) || howOf(entry) === how) &&
      Date.parse(dateOf(entry)) >= since,
  );
}

export type Week = { name: string; summary: string; entries: HistoryEntry[] };

export const weeksOf = (entries: HistoryEntry[], now = new Date()): Week[] =>
  groupByWeek(entries, dateOf, now).map(({ name, items }) => ({
    name,
    summary: summaryOfWeek(items),
    entries: items,
  }));

export function summaryOfWeek(entries: HistoryEntry[]) {
  const deployed = entries.filter(({ state }) => statesOf.deployed.includes(state));
  const total = deployed.filter((entry) => entry.deployed).length;
  const scheduled = deployed.filter((entry) => entry.deployed?.scheduled).length;
  const byHand = total - scheduled;
  if (!total) return 'Sin despliegues';
  const text = `${total} ${total === 1 ? 'despliegue' : 'despliegues'}`;
  const programmed = scheduled === 1 ? 'programado' : 'programados';
  if (!scheduled) return `${text} · a mano`;
  return byHand
    ? `${text} · ${byHand} a mano · ${scheduled} ${programmed}`
    : `${text} · ${programmed}`;
}

export const isFromThisWeek = (entry: HistoryEntry) => isThisWeek(dateOf(entry));

export function badgeOfJourney({ state, failure }: Journey, official: boolean): BadgeText {
  switch (state) {
    case 'installed':
      return { kind: 'ok', label: 'Instalada' };
    case 'deployed':
      return { kind: 'off', icon: 'check', label: 'Desplegada' };
    case 'retired':
      return { kind: 'off', icon: 'minus', label: 'Retirada' };
    case 'pending':
      return { kind: 'new', label: official ? 'Sin desplegar' : 'Nueva' };
    case 'deploying':
      return { kind: 'run', label: 'Desplegando' };
    case 'failed':
      return { kind: 'bad', label: (failure && failureOf(failure)) ?? 'Fallida' };
    case 'replaced':
      return { kind: 'off', icon: 'minus', label: 'Sustituida' };
    case 'creating':
      return { kind: 'run', label: 'En curso' };
    case 'review':
      return { kind: 'wait', label: 'Te espera' };
    case 'skipped':
      return { kind: 'off', icon: 'minus', label: 'Sin desplegar' };
    case 'unchanged':
      return { kind: 'off', icon: 'minus', label: 'Sin cambios' };
  }
}

export function failureOf({ returned, reason }: Pick<JourneyStep, 'returned' | 'reason'>) {
  if (returned) return 'No responde';
  return reason ? reasonName(reason) : undefined;
}

const dots: Record<JourneyStep['kind'], DotStatus> = {
  created: 'succeeded',
  published: 'succeeded',
  deploying: 'running',
  deployed: 'succeeded',
  failed: 'failed',
  skipped: 'skipped',
  returned: 'skipped',
  replaced: 'skipped',
  planned: 'approval',
  ran: 'skipped',
};

export const dotOf = ({ kind }: JourneyStep) => dots[kind];

export function nameOfStep({ kind, other }: JourneyStep) {
  switch (kind) {
    case 'created':
      return 'Creada';
    case 'published':
      return 'Publicada';
    case 'deploying':
      return 'Desplegando';
    case 'deployed':
      return 'Desplegada';
    case 'failed':
      return 'Despliegue fallido';
    case 'skipped':
      return 'Sin desplegar';
    case 'returned':
      return `Vuelta a ${other}`;
    case 'replaced':
      return `Sustituida por ${other}`;
    case 'planned':
      return 'Desplegar';
    case 'ran':
      return 'Ejecución';
  }
}

export const momentOfStep = ({ kind, at }: JourneyStep, now = new Date()) =>
  kind === 'deploying' ? 'Ahora' : displayName(relativeTime(at, now));
