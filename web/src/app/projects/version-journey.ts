import { startOf } from '../audit/filters';
import { displayName, relativeTime } from '../core/text';
import { groupByWeek, isThisWeek } from '../core/weeks';
import type { EnvironmentName } from '../deploy/deployment';
import type { DotStatus } from '../deploy/dot';
import { howNames } from '../nexus/journey';
import { isRunReason, reasonName } from '../schedules/run';
import type { Action, BadgeText } from '../schedules/schedule';
import type { Target } from '../ui/target-icon';

export type JourneyStep = {
  kind:
    | 'created'
    | 'approval'
    | 'deploying'
    | 'deployed'
    | 'failed'
    | 'skipped'
    | 'returned'
    | 'replaced'
    | 'planned'
    | 'ran';
  environment: EnvironmentName | null;
  at: string;
  /** Without it, it was not done from Nexus. */
  scheduled: boolean | null;
  author: string | null;
  other: string | null;
  operationId: string | null;
  runId: string | null;
  scheduleId: string | null;
  reason: string | null;
};

type State =
  | 'active'
  | 'previous'
  | 'retired'
  | 'replaced'
  | 'deploying'
  | 'approval'
  | 'failed'
  | 'pending'
  | 'creating'
  | 'review'
  | 'skipped'
  | 'unchanged';

export type Journey = {
  state: State;
  /** The environment that every version of its component is meant to reach. */
  goal: EnvironmentName;
  at: string;
  created: JourneyStep | null;
  places: Record<EnvironmentName, JourneyStep | null>;
  planned: JourneyStep | null;
};

/** A version of a component, or a run that ended in none. */
export type HistoryEntry = Journey & {
  id: string;
  component: string;
  key: string | null;
  name: string | null;
  action: Action | null;
  ways: { hand: boolean; scheduled: boolean };
  failure: string | null;
  /** The change that was looked for. */
  hit: string | null;
};

export type HistoryComponent = { id: string; name: string; target: Target };

export type ProjectHistory = {
  components: HistoryComponent[];
  entries: HistoryEntry[];
  incomplete: boolean;
};

export const wayNames = {
  all: howNames.all,
  hand: howNames.hand,
  scheduled: howNames.scheduled,
} as const;
export type Way = keyof typeof wayNames;

export const stateNames = {
  active: 'Activa',
  pending: 'Sin pasar a PRO',
  failed: 'Fallida',
  previous: 'Anterior',
  replaced: 'Sustituida',
  unchanged: 'Sin cambios',
} as const;
type StateFilter = keyof typeof stateNames;

const statesOf: Record<StateFilter, readonly State[]> = {
  active: ['active'],
  pending: ['pending', 'deploying', 'approval', 'creating', 'review', 'skipped'],
  failed: ['failed'],
  previous: ['previous', 'retired'],
  replaced: ['replaced'],
  unchanged: ['unchanged'],
};

export type HistoryFilters = { how?: string; component?: string; state?: string; period?: string };

/** What found nothing new only shows up when somebody asks for it. */
export function filterHistory(
  entries: HistoryEntry[],
  { how, component, state, period }: HistoryFilters,
  now = new Date(),
) {
  const states = state && state in statesOf ? statesOf[state as StateFilter] : undefined;
  const since = startOf(period, now).getTime();
  return entries.filter(
    (entry) =>
      (states ? states.includes(entry.state) : entry.state !== 'unchanged') &&
      ((how !== 'hand' && how !== 'scheduled') || entry.ways[how]) &&
      (!component || entry.component === component) &&
      Date.parse(entry.at) >= since,
  );
}

export const NO_DEPLOYMENTS = 'Sin despliegues en PRO';

export type Week = { name: string; summary: string; entries: HistoryEntry[] };

export const weeksOf = (entries: HistoryEntry[], now = new Date()): Week[] =>
  groupByWeek(entries, ({ at }) => at, now).map(({ name, items }) => ({
    name,
    summary: summaryOfWeek(items),
    entries: items,
  }));

export const isFromThisWeek = ({ at }: HistoryEntry) => isThisWeek(at);

export function summaryOfWeek(entries: HistoryEntry[]) {
  const deployed = entries.flatMap(({ places: { pro } }) => (pro?.kind === 'deployed' ? pro : []));
  const total = deployed.length;
  if (!total) return NO_DEPLOYMENTS;
  const count = (way: boolean | null) =>
    deployed.filter(({ scheduled }) => scheduled === way).length;
  const programmed = count(true);
  const ways = [
    { count: count(false), name: 'a mano' },
    { count: programmed, name: programmed === 1 ? 'programado' : 'programados' },
    { count: count(null), name: 'fuera de Nexus' },
  ].filter(({ count }) => count);
  const text = ways.map(({ count, name }) => (ways.length > 1 ? `${count} ${name}` : name));
  return [`${total} ${total === 1 ? 'despliegue' : 'despliegues'} en PRO`, ...text].join(' · ');
}

const launchFailures: Record<string, string> = {
  build: 'No compila',
  domain: 'El dominio no cambia',
  expired: 'Sin respuesta',
  notStarted: 'No ha arrancado',
  verify: 'La web no responde',
};

export function failureText(reason: string | null) {
  if (!reason) return undefined;
  return isRunReason(reason) ? reasonName(reason) : launchFailures[reason];
}

export function badgeOfJourney({ state, goal }: Journey, failure: string | null): BadgeText {
  switch (state) {
    case 'active':
      return { kind: 'ok', label: 'Activa' };
    case 'previous':
      return { kind: 'off', icon: 'check', label: 'Anterior' };
    case 'retired':
      return { kind: 'off', icon: 'minus', label: 'Retirada' };
    case 'replaced':
      return { kind: 'off', icon: 'minus', label: 'Sustituida' };
    case 'deploying':
      return { kind: 'run', label: 'Desplegando' };
    case 'approval':
    case 'review':
      return { kind: 'wait', label: 'Te espera' };
    case 'failed':
      return { kind: 'bad', label: failureText(failure) ?? 'Fallida' };
    case 'pending':
      return { kind: 'new', label: goal === 'pro' ? 'Sin pasar a PRO' : 'Sin desplegar' };
    case 'creating':
      return { kind: 'run', label: 'En curso' };
    case 'skipped':
      return { kind: 'off', icon: 'minus', label: 'Sin desplegar' };
    case 'unchanged':
      return { kind: 'off', icon: 'minus', label: 'Sin cambios' };
  }
}

const dots: Record<JourneyStep['kind'], DotStatus> = {
  created: 'succeeded',
  approval: 'approval',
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

export function nameOfStep({ kind, environment, other }: JourneyStep) {
  const where = (environment ?? 'pro').toUpperCase();
  switch (kind) {
    case 'created':
      return 'Creada';
    case 'approval':
    case 'planned':
      return `Desplegar en ${where}`;
    case 'deploying':
      return `Desplegando en ${where}`;
    case 'deployed':
      return `Desplegada en ${where}`;
    case 'failed':
      return `Despliegue fallido en ${where}`;
    case 'skipped':
      return `Sin desplegar en ${where}`;
    case 'returned':
      return `Vuelta a ${other}`;
    case 'replaced':
      return `Sustituida por ${other}`;
    case 'ran':
      return 'Ejecución';
  }
}

export const momentOfStep = ({ kind, at }: JourneyStep, now = new Date()) =>
  kind === 'deploying' ? 'Ahora' : displayName(relativeTime(at, now));
