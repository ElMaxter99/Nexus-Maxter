import type { badgeIcons } from '../ui/badge';
import type { IconName } from '../ui/icons';
import type { Target } from '../ui/target-icon';
import { badgeOfRun, type RunSummary } from './run';

export type EnvironmentName = 'pre' | 'pro';
export type Repetition = 'once' | 'daily' | 'weekdays' | 'weekly';
/** What moves a deployment to later, instead of stopping it. */
export type RuleBreak = 'weekend' | 'hours';
export type Blocker =
  | 'ciFailed'
  | 'ciRunning'
  | 'preNotDeployed'
  | 'deploymentInProgress'
  | 'versionUnavailable'
  | 'serverOffline'
  | 'notSupported'
  | RuleBreak
  | 'missed'
  | 'unavailable'
  | 'retired';
export type Action = 'deploy' | 'create' | 'both';
export type Level = 'recommended' | 'patch' | 'minor';
export type Release =
  | { kind: 'version'; commit: string; version: string | null; number?: number | null }
  | { kind: 'branch'; branch: string }
  | { kind: 'latest' };
export type RunOutcome =
  'succeeded' | 'failed' | 'running' | 'waiting' | 'cancelled' | 'blocked' | 'unchanged' | null;

export type Conditions = {
  requireCi: boolean;
  requirePre: boolean;
  requireIdle: boolean;
  requireApproval: boolean;
};

export type Schedule = Conditions & {
  id: string;
  componentId: string;
  component: string;
  target: Target;
  environment: EnvironmentName;
  action: Action;
  level: Level | null;
  release: Release | null;
  date: string;
  time: string;
  /** Null when the tag is what deploys. */
  deployTime: string | null;
  repeat: Repetition;
  status: 'active' | 'paused' | 'blocked' | 'done';
  nextRunAt: string;
  blockedBy: Blocker[];
  waitingUntil: string | null;
  lastRun: { at: string; outcome: RunOutcome } | null;
  checksUrl: string | null;
  run: RunSummary | null;
};

export type ScheduleTarget = {
  id: string;
  name: string;
  target: Target;
  /** Null when nobody has said how its versions are created. */
  tagDeploys: boolean | null;
  environments: { name: EnvironmentName; branch: string | null; deployed: string | null }[];
};

export type BadgeText = { kind: keyof typeof badgeIcons; label: string; icon?: IconName };

const TIME_ZONE = 'Europe/Madrid';
const DAY = 86_400_000;

export const repetitionNames: Record<Repetition, string> = {
  once: 'Una vez',
  daily: 'Cada día',
  weekdays: 'De lunes a viernes',
  weekly: 'Cada semana',
};

export const weekdayNames = [
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
  'domingo',
];

export const conditionNames: Record<keyof Conditions, string> = {
  requireCi: 'CI en verde',
  requirePre: 'PRE funciona',
  requireIdle: 'Sin otro despliegue en curso',
  requireApproval: 'Aprobación manual',
};

export const actionNames: Record<Action, string> = {
  create: 'Crear versión',
  deploy: 'Desplegar',
  both: 'Crear y desplegar',
};

export const levelNames: Record<Level, string> = {
  recommended: 'Recomendada',
  patch: 'Arreglo',
  minor: 'Novedad',
};

export const LATEST = 'Última sin desplegar';

export const blockerNames: Record<Blocker, string> = {
  ciFailed: 'CI con fallos',
  ciRunning: 'CI en curso',
  preNotDeployed: 'Sin pasar por PRE',
  deploymentInProgress: 'Otro despliegue en curso',
  versionUnavailable: 'Versión no disponible',
  serverOffline: 'Servidor sin conexión',
  notSupported: 'Despliegue no disponible',
  weekend: 'Fin de semana',
  hours: 'Fuera de horario',
  missed: 'Nexus no estaba activo',
  unavailable: 'Proveedor sin respuesta',
  retired: 'Versión retirada',
};

export const waits: Partial<Record<Blocker, string>> = {
  ciRunning: 'a la CI',
  deploymentInProgress: 'a otro despliegue',
  serverOffline: 'al servidor',
  unavailable: 'al proveedor',
};

const format = (options: Intl.DateTimeFormatOptions, locale = 'es') =>
  new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, ...options });
const clock = format({ hour: '2-digit', minute: '2-digit' });
const weekday = format({ weekday: 'long' });
const shortDate = format({ day: 'numeric', month: 'short' });
const isoDate = format({ year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA');

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const localDay = (moment: Date) => isoDate.format(moment);

export const clockTime = (moment: string) => clock.format(new Date(moment));

export function dayName(moment: string | Date, now = new Date(), withWeekday = false) {
  const date = new Date(moment);
  const days = (Date.parse(localDay(date)) - Date.parse(localDay(now))) / DAY;
  if (days === 0) return 'hoy';
  if (days === 1) return 'mañana';
  if (days === -1) return 'ayer';
  return withWeekday && days > 0 && days < 7 ? weekday.format(date) : shortDate.format(date);
}

export const dayAndTime = (moment: string, now = new Date(), withWeekday = false) =>
  `${capitalize(dayName(moment, now, withWeekday))}, ${clockTime(moment)}`;

export const weekdayAt = (moment: string) => capitalize(weekday.format(new Date(moment)));

/** The day is only told when it is not the one it started. */
export const momentFrom = (start: string, moment: string) =>
  localDay(new Date(moment)) === localDay(new Date(start))
    ? clockTime(moment)
    : `${weekdayAt(moment)}, ${clockTime(moment)}`;

export function untilWhen(moment: string, now = new Date()) {
  const time = `a las ${clockTime(moment)}`;
  if (localDay(new Date(moment)) <= localDay(now)) return time;
  const day = dayName(moment, now, true);
  return day === 'mañana' ? `${day} ${time}` : `el ${day} ${time}`;
}

/** A moment that has passed, with its weekday while there is only one like it. */
export function pastMoment(moment: string, now = new Date()) {
  const days = (Date.parse(localDay(now)) - Date.parse(localDay(new Date(moment)))) / DAY;
  const day = days > 1 && days < 7 ? weekday.format(new Date(moment)) : dayName(moment, now);
  return `${capitalize(day)}, ${clockTime(moment)}`;
}

export function nextMoment(
  { repeat, nextRunAt }: Pick<Schedule, 'repeat' | 'nextRunAt'>,
  now = new Date(),
) {
  return dayAndTime(nextRunAt, now, repeat !== 'once');
}

export const repetitionName = ({ repeat, date }: Pick<Schedule, 'repeat' | 'date'>) =>
  repeat === 'weekly' && date ? `Cada ${weekdayOf(date)}` : repetitionNames[repeat];

export function summary(
  schedule: Pick<Schedule, 'repeat' | 'date' | 'nextRunAt' | 'time' | 'deployTime'>,
  now = new Date(),
) {
  const { repeat, time, deployTime } = schedule;
  const moment =
    repeat === 'once' ? nextMoment(schedule, now) : `${repetitionName(schedule)}, ${time}`;
  return deployTime ? `${moment} y ${deployTime}` : moment;
}

export function fullDate(date: string, time: string) {
  return `${fullDay(date)}, ${time}`;
}

export const fullDay = (date: string) =>
  `${capitalize(weekdayOf(date))}, ${shortDate.format(noon(date))}`;

const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const weekdayOf = (date: string) => weekday.format(noon(date));

type Version = { version: string | null; commit: string; number?: number | null };

export const versionName = ({ version, commit, number }: Version) =>
  version ?? (number ? `N.º ${number}` : commit.slice(0, 7));

export function releaseName(release: Release) {
  if (release.kind === 'latest') return LATEST;
  return release.kind === 'branch' ? release.branch : versionName(release);
}

export const contentName = ({ release, level }: Schedule) =>
  release ? releaseName(release) : levelNames[level ?? 'recommended'];

export const reasonsOf = ({ blockedBy }: Schedule) =>
  blockedBy.map((blocker) => blockerNames[blocker]).join(', ');

export function stateOf(schedule: Schedule, now = new Date()): BadgeText {
  const { status, repeat, nextRunAt, waitingUntil, blockedBy, run } = schedule;
  if (status === 'paused') return { kind: 'off', label: 'En pausa' };
  if (
    run &&
    (run.unfinished || run.state === 'review' || status === 'blocked' || status === 'done')
  ) {
    return badgeOfRun(run);
  }
  if (status === 'done') return { kind: 'ok', label: 'Lanzado' };
  const [reason] = blockedBy;
  if (status === 'blocked') return { kind: 'bad', label: nameOf(reason) };
  if (waitingUntil) return { kind: 'wait', label: nameOf(reason) };
  if (repeat === 'once') return { kind: 'ok', label: 'Listo' };
  return { kind: 'ok', label: `Próximo: ${dayName(nextRunAt, now, true)}` };
}

export function waitingText({ waitingUntil, blockedBy }: Schedule, now = new Date()) {
  if (!waitingUntil) return undefined;
  if (blockedBy.some((blocker) => blocker === 'weekend' || blocker === 'hours')) {
    return `Desplegará ${untilWhen(waitingUntil, now)}`;
  }
  const reason = blockedBy.map((blocker) => waits[blocker]).find(Boolean);
  return `Esperando ${reason ?? ''} hasta las ${clockTime(waitingUntil)}`.replace('  ', ' ');
}

export function missedText(schedule: Schedule, now = new Date()) {
  const { lastRun, blockedBy, waitingUntil } = schedule;
  if (waitingUntil || lastRun?.outcome !== 'blocked' || blockedBy.length === 0) return undefined;
  const day = capitalize(dayName(lastRun.at, now));
  return `${day} no se ha desplegado: ${reasonsOf(schedule)}`;
}

const outcomeKinds = {
  succeeded: 'ok',
  failed: 'bad',
  blocked: 'bad',
  unchanged: 'off',
  running: 'run',
  waiting: 'wait',
  cancelled: 'off',
} as const;

export function lastRunOf({ lastRun }: Schedule, now = new Date()): BadgeText | undefined {
  if (!lastRun) return undefined;
  const kind = lastRun.outcome ? outcomeKinds[lastRun.outcome] : 'off';
  return { kind, label: dayAndTime(lastRun.at, now) };
}

function nameOf(blocker: Blocker | undefined) {
  return blocker ? blockerNames[blocker] : 'Sin desplegar';
}
