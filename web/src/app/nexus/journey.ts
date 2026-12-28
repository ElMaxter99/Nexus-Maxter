import { startOf } from '../audit/filters';
import { displayName, relativeTime } from '../core/text';
import type { DotStatus } from '../deploy/dot';
import { type Action, type BadgeText, localDay } from '../schedules/schedule';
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

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const dayAndMonth = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
const withYear = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });

/** The days are counted at midnight in Greenwich, where they all last the same. */
const mondayOf = (moment: Date) => {
  const day = Date.parse(localDay(moment));
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
};

function weekName(monday: number, now: Date) {
  const weeksAgo = (mondayOf(now) - monday) / WEEK;
  if (weeksAgo === 0) return 'Esta semana';
  if (weeksAgo === 1) return 'Semana pasada';
  const localDate = (day: number) => {
    const date = new Date(day);
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  };
  const [first, last] = [localDate(monday), localDate(monday + WEEK - DAY)];
  const end = (last.getFullYear() === now.getFullYear() ? dayAndMonth : withYear).format(last);
  return first.getMonth() === last.getMonth()
    ? `${first.getDate()} – ${end}`
    : `${dayAndMonth.format(first)} – ${end}`;
}

export type Week = { name: string; summary: string; entries: HistoryEntry[] };

export function weeksOf(entries: HistoryEntry[], now = new Date()): Week[] {
  const weeks = new Map<number, HistoryEntry[]>();
  for (const entry of entries) {
    const monday = mondayOf(new Date(dateOf(entry)));
    weeks.set(monday, [...(weeks.get(monday) ?? []), entry]);
  }
  return [...weeks]
    .sort(([one], [other]) => other - one)
    .map(([monday, entries]) => ({
      name: weekName(monday, now),
      summary: summaryOfWeek(entries),
      entries,
    }));
}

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

export const isThisWeek = (entry: HistoryEntry, now = new Date()) =>
  mondayOf(new Date(dateOf(entry))) === mondayOf(now);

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
