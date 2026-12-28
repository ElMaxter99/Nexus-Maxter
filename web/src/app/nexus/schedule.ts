import type { DotStatus } from '../deploy/dot';
import {
  type Action,
  type BadgeText,
  type Blocker,
  blockerNames,
  capitalize,
  clockTime,
  dayAndTime,
  dayName,
  fullDay,
  type Level,
  levelNames,
  localDay,
  type Repetition,
  repetitionName,
  summary,
  waits,
  weekdayNames,
} from '../schedules/schedule';
import { allowedTimes, breakNames, type NexusRules, type RuleBreak } from './rules';

type Reason = Blocker | 'taken' | 'irreversible' | 'token';
type RunState =
  | 'creating'
  | 'approval'
  | 'waiting'
  | 'deploying'
  | 'created'
  | 'deployed'
  | 'retired'
  | 'unchanged'
  | 'review'
  | 'failed'
  | 'skipped'
  | 'replaced';

export type NexusRun = {
  id: string;
  action: Action | null;
  state: RunState;
  unfinished: boolean;
  plannedAt: string;
  deployAt: string | null;
  movedFrom: string | null;
  movedBy: RuleBreak | null;
  version: string | null;
  previousVersion: string | null;
  createdVersionAt: string | null;
  deploymentId: string | null;
  deployedAt: string | null;
  returned: boolean;
  installed: boolean;
  reason: Reason | null;
  url: string | null;
};

export type NexusSchedule = {
  id: string;
  action: Action;
  level: Level | null;
  date: string;
  time: string;
  deployTime: string | null;
  /** From 1, Monday, to 7. Without it, the same day that the version is created. */
  deployDay: number | null;
  repeat: Repetition;
  requireIdle: boolean;
  requireApproval: boolean;
  status: 'active' | 'paused' | 'done';
  nextRunAt: string;
  run: NexusRun | null;
};

export type Moments = {
  createAt: string | null;
  deployAt: string | null;
  movedFrom: string | null;
  movedBy: RuleBreak | null;
};

export type NexusScheduleWithRuns = NexusSchedule & {
  runs: NexusRun[];
  rules: NexusRules;
  next: Moments;
};

const DAY = 86_400_000;
const REFRESH_WHILE_STILL = 30_000;
const REFRESH_WHILE_RUNNING = 5_000;
const LATEST = 'Última publicada';
const ownReasons: Record<Exclude<Reason, Blocker>, string> = {
  taken: 'El tag ya existe',
  irreversible: 'Sin vuelta atrás',
  token: 'El token de Cloudflare ha caducado',
};

export const reasonName = (reason: Reason) =>
  reason in ownReasons
    ? ownReasons[reason as keyof typeof ownReasons]
    : blockerNames[reason as Blocker];

export const conditionsOf = ({
  action,
  requireIdle,
  requireApproval,
  rules,
}: Pick<NexusScheduleWithRuns, 'action' | 'requireIdle' | 'requireApproval' | 'rules'>) => [
  ...alwaysFor(action, rules),
  ...(action !== 'create' && requireIdle ? ['Sin otro despliegue en curso'] : []),
  ...(action !== 'create' && requireApproval ? ['Aprobación manual'] : []),
];

export const alwaysFor = (action: Action, rules?: NexusRules) => [
  ...(action === 'deploy' ? [] : ['Hay cambios nuevos', 'Ensayo correcto']),
  ...(action === 'create' ? [] : ['Con vuelta atrás', ...(rules ? allowedTimes(rules) : [])]),
];

export function momentOf(schedule: Omit<NexusSchedule, 'run'>) {
  const { repeat, nextRunAt, time, deployTime, deployDay } = schedule;
  const day =
    repeat === 'once'
      ? dayAndTime(nextRunAt)
      : `${capitalize(repetitionName(schedule).replace(/^Cada (?!día)/, ''))}, ${time}`;
  if (deployDay) return `${day} · ${capitalize(weekdayNames[deployDay - 1] ?? '')}, ${deployTime}`;
  return deployTime ? `${day} y ${deployTime}` : day;
}

export const deployDayName = (day: number | null) =>
  day ? `El ${weekdayNames[day - 1]}` : 'El mismo día';

export const summaryOf = (schedule: Omit<NexusSchedule, 'run'>) =>
  schedule.deployDay
    ? `${summary({ ...schedule, deployTime: null })} · ${deployDayName(schedule.deployDay)}, ${schedule.deployTime}`
    : summary(schedule);

export function factsOf(schedule: NexusScheduleWithRuns) {
  const { action, level, time, deployTime, deployDay, status, repeat, next, date } = schedule;
  const when = (at: string) =>
    repeat === 'once' ? `${fullDay(date)}, ${at}` : `${repetitionName(schedule)}, ${at}`;
  const facts = [
    { label: 'Versión', value: action === 'deploy' ? LATEST : levelNames[level ?? 'recommended'] },
  ];
  if (action !== 'deploy') facts.push({ label: 'Crear', value: when(time) });
  if (action !== 'create') {
    const value = deployDay
      ? `${deployDayName(deployDay)}, ${deployTime}`
      : when(deployTime ?? time);
    facts.push({ label: 'Desplegar', value });
  }
  const nextAt = next.createAt ?? next.deployAt;
  if (status === 'active' && repeat !== 'once' && nextAt) {
    facts.push({ label: 'Próxima', value: fullDay(localDay(new Date(nextAt))) });
  }
  return facts;
}

/** What still needs someone stays in sight, and the rest only for a day. */
export const isRecent = ({ state, unfinished, plannedAt }: NexusRun, now = Date.now()) =>
  unfinished || state === 'failed' || state === 'review' || now - Date.parse(plannedAt) < DAY;

const isAhead = ({ deployAt }: NexusRun, now: number) => !!deployAt && Date.parse(deployAt) > now;

export function badgeOf(run: NexusRun, now = Date.now()): BadgeText {
  switch (run.state) {
    case 'waiting':
      return isAhead(run, now)
        ? { kind: 'wait', label: `Desplegará ${untilWhen(run.deployAt ?? '', now)}` }
        : { kind: 'run', label: 'En curso' };
    case 'approval':
    case 'review':
      return { kind: 'wait', label: 'Te espera' };
    case 'deployed':
      return { kind: 'ok', label: 'Desplegada' };
    case 'created':
      return { kind: 'ok', label: 'Creada' };
    case 'failed':
      return { kind: 'bad', label: failedToCreate(run) ? 'No creada' : 'Fallida' };
    case 'retired':
      return { kind: 'off', icon: 'minus', label: 'Retirada' };
    case 'unchanged':
      return { kind: 'off', icon: 'minus', label: 'Sin cambios' };
    case 'replaced':
      return { kind: 'off', icon: 'minus', label: 'Sustituida' };
    case 'skipped':
      return { kind: 'off', icon: 'minus', label: 'Sin desplegar' };
    default:
      return { kind: 'run', label: 'En curso' };
  }
}

function untilWhen(moment: string, now: number) {
  const day = dayName(moment, new Date(now), true);
  if (day === 'hoy') return `a las ${clockTime(moment)}`;
  return day === 'mañana' ? day : `el ${day}`;
}

/** In a list of what has happened, the reason says more than the failure. */
export function outcomeOf(run: NexusRun): BadgeText {
  if (run.state !== 'failed') return badgeOf(run);
  if (run.returned) return { kind: 'bad', label: 'No responde' };
  return run.reason ? { kind: 'bad', label: reasonName(run.reason) } : badgeOf(run);
}

export const shortDayOf = ({ plannedAt }: NexusRun, now = new Date()) =>
  capitalize(dayName(plannedAt, now));

export const dayOf = (run: NexusRun, now = new Date()) => {
  const name = shortDayOf(run, now);
  const { plannedAt } = run;
  const [, date] = fullDay(localDay(new Date(plannedAt))).split(', ');
  return /\d/.test(name) ? name : `${name}, ${date}`;
};

const failedToCreate = ({ action, createdVersionAt, deployAt, reason }: NexusRun) =>
  action !== 'deploy' &&
  !createdVersionAt &&
  (!!deployAt || reason === 'ciFailed' || reason === 'taken');

export function noteOf(
  run: NexusRun,
  { action }: Pick<NexusSchedule, 'action'>,
): { kind: 'bad' | 'wait'; text: string } | undefined {
  const { state, version, previousVersion, reason, returned, createdVersionAt } = run;
  if (state === 'review') {
    const what = reason === 'irreversible' ? 'no tiene vuelta atrás' : 'es un cambio grande';
    return { kind: 'wait', text: `${version} ${what}` };
  }
  if (state !== 'failed') return undefined;
  if (returned) {
    return { kind: 'bad', text: `${version} no responde. Nexus ha vuelto a ${previousVersion}` };
  }
  const done = action !== 'deploy' && !createdVersionAt ? 'creado' : 'desplegado';
  const what = `${version ?? 'La versión'} no se ha ${done}`;
  return { kind: 'bad', text: reason ? `${what}: ${reasonName(reason)}` : what };
}

export type RunStep = { name: string; status: DotStatus; detail: string };
type Progress = Omit<RunStep, 'name'>;

const NOT_DONE = { status: 'waiting', detail: 'No' } as const;

export function stepsOf(
  run: NexusRun,
  { action }: Pick<NexusSchedule, 'action'>,
  now = Date.now(),
): RunStep[] {
  if (run.state === 'unchanged') return [];
  const { movedFrom, movedBy } = run;
  return [
    ...(action === 'deploy'
      ? []
      : [{ name: run.version ? `Crear ${run.version}` : 'Crear versión', ...creation(run) }]),
    ...(movedFrom && movedBy
      ? [
          {
            name: `${weekdayOf(movedFrom)}, ${clockTime(movedFrom)}`,
            status: 'waiting' as const,
            detail: breakNames[movedBy],
          },
        ]
      : []),
    ...(action === 'create'
      ? []
      : [{ name: 'Desplegar', ...deployment(run, action === 'deploy', now) }]),
  ];
}

const weekdayOf = (moment: string) => fullDay(localDay(new Date(moment))).split(',')[0] ?? '';

/** The day is only told when it is not the one of the run. */
const momentIn = ({ plannedAt }: NexusRun, moment: string) =>
  localDay(new Date(moment)) === localDay(new Date(plannedAt))
    ? clockTime(moment)
    : `${weekdayOf(moment)}, ${clockTime(moment)}`;

const waitingFor = ({ reason }: NexusRun, otherwise: string) => {
  const awaited = reason && waits[reason as Blocker];
  return awaited ? `Esperando ${awaited}` : otherwise;
};

function creation(run: NexusRun): Progress {
  const { state, createdVersionAt, plannedAt } = run;
  if (createdVersionAt) return { status: 'succeeded', detail: clockTime(createdVersionAt) };
  if (state === 'failed') return { status: 'failed', detail: clockTime(plannedAt) };
  if (state === 'review') return { status: 'approval', detail: 'Sin crear' };
  return state === 'creating'
    ? { status: 'running', detail: waitingFor(run, 'Creando') }
    : NOT_DONE;
}

function deployment(run: NexusRun, alone: boolean, now: number): Progress {
  const { state, deployAt, deployedAt, createdVersionAt, plannedAt, reason } = run;
  const planned = momentIn(run, deployAt ?? plannedAt);
  switch (state) {
    case 'creating':
      return { status: 'waiting', detail: planned };
    case 'waiting':
      return isAhead(run, now)
        ? { status: 'approval', detail: planned }
        : { status: 'running', detail: waitingFor(run, 'Desplegando') };
    case 'deploying':
      return { status: 'running', detail: 'Desplegando' };
    case 'approval':
      return { status: 'approval', detail: 'Sin desplegar' };
    case 'review':
      return reason === 'irreversible' ? { status: 'approval', detail: 'Sin desplegar' } : NOT_DONE;
    case 'deployed':
    case 'retired':
      return { status: 'succeeded', detail: momentIn(run, deployedAt ?? plannedAt) };
    case 'failed':
      return alone || createdVersionAt
        ? { status: 'failed', detail: deployedAt ? momentIn(run, deployedAt) : planned }
        : NOT_DONE;
    default:
      return NOT_DONE;
  }
}

export const refreshOf = ({ state }: NexusRun) =>
  state === 'waiting' || state === 'approval' ? REFRESH_WHILE_STILL : REFRESH_WHILE_RUNNING;
