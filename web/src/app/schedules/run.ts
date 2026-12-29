import type { OperationStatus } from '../deploy/deployment';
import type { DotStatus } from '../deploy/dot';
import {
  type Action,
  type BadgeText,
  type Blocker,
  blockerNames,
  clockTime,
  type EnvironmentName,
  momentFrom,
  type RuleBreak,
  type Schedule,
  untilWhen,
  waits,
  weekdayAt,
} from './schedule';

export type RunReason =
  Blocker | 'conflict' | 'taken' | 'protected' | 'tagWorkflow' | 'preFailed' | 'moved';

export type RunState =
  | 'creating'
  | 'approval'
  | 'staging'
  | 'waiting'
  | 'looking'
  | 'created'
  | 'unchanged'
  | 'review'
  | 'failed'
  | 'replaced'
  | 'skipped'
  | 'deploying'
  | 'pending'
  | 'deployed'
  | 'returning'
  | 'retired';

export type RunSummary = {
  id: string;
  state: RunState;
  unfinished: boolean;
  plannedAt: string;
  deployAt: string | null;
  taggedAt: string | null;
  tag: string | null;
  reason: RunReason | null;
  branches: string[] | null;
};

type LaunchedStep = {
  id: string;
  status: OperationStatus;
  createdAt: string;
  finishedAt: string | null;
  url: string | null;
};

export type Run = RunSummary & {
  action: Action | null;
  environment: EnvironmentName;
  previousTag: string | null;
  movedFrom: string | null;
  movedBy: RuleBreak | null;
  staging: LaunchedStep | null;
  deployment: LaunchedStep | null;
  rollback: (LaunchedStep & { version: string | null }) | null;
  /** What to go back to, while it is still possible. */
  returnTo: string | null;
};

export type PastRun = Pick<
  RunSummary,
  'id' | 'state' | 'plannedAt' | 'tag' | 'taggedAt' | 'reason'
> & { action?: Action | null };

/** A run on its own, with the schedule that it comes from. */
export type RunDetails = {
  run: Run;
  schedule: Schedule & { projectId: string; deleted: boolean };
  /** Whether something can still be decided about it. */
  current: boolean;
};

export type ScheduleWithRuns = Omit<Schedule, 'run'> & { run: Run | null; runs: PastRun[] };

const ownReasons: Record<Exclude<RunReason, Blocker>, string> = {
  conflict: 'Conflicto',
  taken: 'El tag ya existe',
  protected: 'GitHub no permite mover las ramas',
  tagWorkflow: 'Workflow de PRO distinto',
  preFailed: 'PRE ha fallado',
  moved: 'La rama ha cambiado',
};

export const isRunReason = (reason: string): reason is RunReason =>
  reason in ownReasons || reason in blockerNames;

export const reasonName = (reason: RunReason) =>
  reason in ownReasons
    ? ownReasons[reason as keyof typeof ownReasons]
    : blockerNames[reason as Blocker];

export function badgeOfRun({
  state,
  deployAt,
  taggedAt,
  action,
}: Pick<RunSummary, 'state' | 'deployAt' | 'taggedAt'> & Pick<PastRun, 'action'>): BadgeText {
  switch (state) {
    case 'waiting':
      return {
        kind: 'wait',
        label: deployAt ? `Desplegará ${untilWhen(deployAt)}` : 'Te espera',
      };
    case 'looking':
      return { kind: 'wait', label: `Volverá a mirar ${untilWhen(deployAt ?? '')}` };
    case 'approval':
    case 'pending':
    case 'review':
      return { kind: 'wait', label: 'Te espera' };
    case 'deployed':
      return { kind: 'ok', label: 'Desplegada' };
    case 'created':
      return { kind: 'ok', label: 'Creada' };
    case 'failed':
      return { kind: 'bad', label: taggedAt || action === 'deploy' ? 'Fallida' : 'No creada' };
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

/** In a list of what has happened, the reason says more than the failure. */
export function outcomeOf(run: Omit<PastRun, 'id' | 'tag'>): BadgeText {
  if (run.state === 'looking') return badgeOfRun({ ...run, state: 'unchanged', deployAt: null });
  if (run.state !== 'failed' || !run.reason) return badgeOfRun({ ...run, deployAt: null });
  return { kind: 'bad', label: reasonName(run.reason) };
}

export function noteOfRun(run: Run): { kind: 'bad' | 'wait'; text: string } | undefined {
  const { state, tag, taggedAt, previousTag, reason, branches, deployment, action } = run;
  if (state === 'review') return { kind: 'wait', text: `${tag} es un cambio grande` };
  if (state !== 'failed') return undefined;
  if (deployment) {
    const active = previousTag ? `. ${run.environment.toUpperCase()} sigue en ${previousTag}` : '';
    return { kind: 'bad', text: `${tag} ha fallado${active}` };
  }
  const [into, from] = branches ?? [];
  const why = into && from ? `${into} choca con ${from}` : reason && reasonName(reason);
  const done = taggedAt || action === 'deploy' ? 'desplegado' : 'creado';
  const what = `${tag ?? 'La versión'} no se ha ${done}`;
  return { kind: 'bad', text: why ? `${what}: ${why}` : what };
}

export type RunStep = { name: string; status: DotStatus; detail: string };

const NOT_DONE = { status: 'waiting', detail: 'No' } as const;
const UNCHANGED = { status: 'waiting', detail: 'Sin cambios' } as const;

export function stepsOf(run: Run, schedule: Pick<Schedule, 'action' | 'requirePre'>): RunStep[] {
  if (run.state === 'unchanged') return [];
  const { rollback } = run;
  const back = rollback
    ? [
        {
          name: `Volver a ${rollback.version ?? run.previousTag ?? ''}`,
          ...launched(rollback),
        },
      ]
    : [];
  if (run.action === 'deploy') {
    return [{ name: `Desplegar en ${run.environment.toUpperCase()}`, ...deployment(run) }, ...back];
  }
  return [
    { name: run.tag ? `Crear ${run.tag}` : 'Crear versión', ...creation(run) },
    ...(run.staging || (schedule.requirePre && run.deployAt)
      ? [{ name: 'Desplegar en PRE', ...staging(run) }]
      : []),
    ...moved(run),
    ...((run.action ?? schedule.action) === 'both' || run.deployment
      ? [{ name: 'Desplegar en PRO', ...deployment(run) }]
      : []),
    ...back,
  ];
}

/** When it would have been deployed without the rules. */
const moved = ({ movedFrom, movedBy }: Run): RunStep[] =>
  movedFrom && movedBy
    ? [
        {
          name: `${weekdayAt(movedFrom)}, ${clockTime(movedFrom)}`,
          status: 'waiting',
          detail: blockerNames[movedBy],
        },
      ]
    : [];

function creation(run: Run): Omit<RunStep, 'name'> {
  const { state, tag, previousTag, taggedAt, plannedAt, deployAt, reason } = run;
  if (taggedAt) return { status: 'succeeded', detail: clockTime(taggedAt) };
  if (state === 'failed') return { status: 'failed', detail: clockTime(plannedAt) };
  if (state === 'review' || state === 'approval') {
    return { status: 'approval', detail: 'Sin crear' };
  }
  if (state === 'waiting' && deployAt) {
    return { status: 'waiting', detail: momentFrom(plannedAt, deployAt) };
  }
  if (state === 'looking' || (state === 'skipped' && !tag && previousTag)) return UNCHANGED;
  if (state !== 'creating') return NOT_DONE;
  const awaited = reason && waits[reason as Blocker];
  return { status: 'running', detail: awaited ? `Esperando ${awaited}` : 'Creando' };
}

function staging({ state, staging: step, plannedAt }: Run): Omit<RunStep, 'name'> {
  if (step) return launched(step, plannedAt);
  if (state === 'staging') return { status: 'running', detail: 'Desplegando' };
  return state === 'creating' ? { status: 'waiting', detail: '' } : NOT_DONE;
}

function deployment(run: Run): Omit<RunStep, 'name'> {
  const { action, state, deployment: step, deployAt, taggedAt, plannedAt, reason } = run;
  const planned = deployAt ? momentFrom(plannedAt, deployAt) : '';
  if (step) return launched(step, plannedAt);
  if (state === 'waiting' || state === 'looking') return { status: 'approval', detail: planned };
  if (state === 'creating' || state === 'staging') return { status: 'waiting', detail: planned };
  if (state === 'failed' && action === 'deploy') {
    return { status: 'failed', detail: clockTime(plannedAt) };
  }
  if (state === 'failed' && taggedAt && reason !== 'preFailed') {
    return { status: 'failed', detail: planned };
  }
  return NOT_DONE;
}

function launched(
  { status, createdAt, finishedAt }: LaunchedStep,
  plannedAt = finishedAt ?? createdAt,
): Omit<RunStep, 'name'> {
  const at = momentFrom(plannedAt, finishedAt ?? createdAt);
  if (status === 'succeeded') return { status: 'succeeded', detail: at };
  if (status === 'running') return { status: 'running', detail: 'Desplegando' };
  if (status === 'waiting') return { status: 'approval', detail: 'Sin aprobar' };
  return status === 'rejected' ? NOT_DONE : { status: 'failed', detail: at };
}
