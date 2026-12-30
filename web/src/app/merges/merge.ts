import { plural } from '../core/text';
import type { CheckStatus, Operation } from '../deploy/deployment';
import type { DotStatus } from '../deploy/dot';
import { timelineOf } from '../deploy/timeline';
import { checkText, longDuration, shortCommit } from '../deploy/wording';
import type { Commit } from '../projects/project-details';

export type Branch = { name: string; title: string; createdAt: string | null };
export type Mergeable = { into: string; branches: Branch[] };
export type Comparison = {
  into: string;
  head: string;
  base: string;
  count: number;
  commits: Commit[];
};
export type Rehearsal = { conflicts: string[]; changedFiles: number };
export type MergeChecks = {
  ci: { status: CheckStatus; jobs: number; failedJobs: number; seconds: number | null };
  deploying: { version: string | null; commit: string } | null;
};
export type Outcome =
  | { status: 'merged'; commit: string; operationId: string | null; isQueued: boolean }
  | { status: 'moved'; branch: string }
  | { status: 'current' | 'conflict' | 'protected' };
export type Merged = Extract<Outcome, { status: 'merged' }>;

export type Row = { dot: DotStatus; text: string; detail: string };

const row = (dot: DotStatus, text: string, detail = ''): Row => ({ dot, text, detail });

/** What the simulation has already done, what it is doing and what is left. */
export function progressRows(comparison?: Comparison, rehearsal?: Rehearsal): Row[] {
  return [
    comparison
      ? row('passed', 'Ramas comparadas', plural(comparison.count, 'commit', 'commits'))
      : row('running', 'Comparando ramas'),
    rehearsal
      ? cleanRow(rehearsal)
      : comparison
        ? row('running', 'Probando la mezcla')
        : row('waiting', 'Probar la mezcla'),
    rehearsal ? row('running', 'Mirando la CI') : row('waiting', 'CI de la rama'),
  ];
}

const cleanRow = ({ changedFiles }: Rehearsal) =>
  row('passed', 'Sin conflictos', changedFiles ? plural(changedFiles, 'archivo', 'archivos') : '');

export function checkRows(
  rehearsal: Rehearsal,
  { ci, deploying }: MergeChecks,
  isMoved = false,
): Row[] {
  return [
    isMoved ? row('waiting', 'Sin conflictos', 'Por repetir') : cleanRow(rehearsal),
    ciRow(ci),
    deploying
      ? row(
          'warned',
          `PRE está desplegando ${deploying.version ?? shortCommit(deploying.commit)}`,
          'Irá después',
        )
      : row('passed', 'PRE libre'),
  ];
}

function ciRow({ status, jobs, failedJobs, seconds }: MergeChecks['ci']): Row {
  if (status === 'failed') {
    return row('warned', 'La CI ha fallado', failedJobs ? `${failedJobs} de ${jobs} trabajos` : '');
  }
  const took = seconds === null ? '' : lasting(seconds);
  return row(status, checkText('ci', status), took);
}

const lasting = (seconds: number) => longDuration(new Date(0).toISOString(), null, seconds * 1000);

/** Merging is the first stage of the deployment that comes after it. */
export function deploymentRows(
  into: string,
  merged: Merged | undefined,
  operation: Operation | undefined,
  now: number,
): Row[] {
  if (!merged) {
    return [row('running', `Mezclando en ${into}`), row('waiting', 'Desplegar en PRE')];
  }
  const done = row('succeeded', `Mezclada en ${into}`, shortCommit(merged.commit));
  if (!operation) {
    if (merged.operationId) return [done, row('running', 'Desplegar en PRE')];
    return [
      done,
      merged.isQueued
        ? row('queued', 'Desplegar en PRE', 'Irá después')
        : row('failed', 'Desplegar en PRE'),
    ];
  }
  const stages = timelineOf({ ...operation, needsApproval: false });
  return [
    done,
    ...stages.map(({ name, status, startedAt, finishedAt }) =>
      row(
        status,
        name,
        startedAt && status !== 'skipped'
          ? longDuration(startedAt, finishedAt ?? operation.finishedAt, now)
          : '',
      ),
    ),
  ];
}
