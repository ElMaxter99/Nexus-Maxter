import type { Operation, Stage } from './deployment';
import type { DotStatus } from './dot';
import { environmentLabel, stageName } from './wording';

export type TimelineEntry = {
  key: string;
  name: string;
  status: DotStatus;
  startedAt: string | null;
  finishedAt: string | null;
  /** The operation that keeps the log of this stage, when it has one. */
  operationId: string | null;
  stage: Stage | null;
};

export const APPROVAL = 'approval';

/** PRE, the approval and PRO read as one line, although PRE and PRO are two operations. */
export function timelineOf(operation: Operation): TimelineEntry[] {
  const { id, sourceId, source, status, environment, needsApproval } = operation;
  const launched = operation.stages.length > 0 || status === 'running' || status === 'succeeded';
  const waitsApproval = environment === 'pro' && (source || !launched) && status !== 'failed';
  const own = operation.stages.map((stage) =>
    entryOf(id, stage, status === 'cancelled' && stage.status === 'skipped'),
  );
  const whole = (name: string, whole: DotStatus): TimelineEntry => ({
    ...blank,
    key: name,
    name,
    status: whole,
  });
  const pro = whole('Desplegar en PRO', 'waiting');

  if (environment === 'pro' && (source || waitsApproval)) {
    const approval: TimelineEntry = {
      ...whole(APPROVAL, approvalStatus(operation, launched)),
      name: 'Aprobación',
    };
    return [
      ...(source?.stages.map((stage) => entryOf(sourceId ?? '', stage)) ?? []),
      approval,
      ...(own.length ? own : [{ ...pro, status: wholeStatus(operation, launched) }]),
    ];
  }
  const name = `Desplegar en ${environmentLabel(environment)}`;
  return [
    ...(own.length ? own : [whole(name, wholeStatus(operation, true))]),
    ...(needsApproval ? [{ ...whole(APPROVAL, 'waiting'), name: 'Aprobación' }, pro] : []),
  ];
}

export function currentKey(entries: TimelineEntry[]) {
  const notable = ['running', 'failed', 'approval', 'stopped'];
  return (
    entries.find(({ status }) => notable.includes(status)) ??
    entries.findLast(({ status }) => status !== 'waiting') ??
    entries[0]
  )?.key;
}

const blank = { startedAt: null, finishedAt: null, operationId: null, stage: null };

function entryOf(operationId: string, stage: Stage, stopped = false): TimelineEntry {
  return {
    key: `${operationId}/${stage.id}`,
    name: stageName(stage.name),
    status: stopped && stage.startedAt ? 'stopped' : stage.status,
    startedAt: stage.startedAt,
    finishedAt: stage.finishedAt,
    operationId,
    stage,
  };
}

function approvalStatus({ status }: Operation, launched: boolean): DotStatus {
  if (status === 'waiting') return 'approval';
  return launched || status === 'failed' ? 'succeeded' : 'stopped';
}

function wholeStatus({ status }: Operation, launched: boolean): DotStatus {
  if (status === 'running' || status === 'failed' || status === 'succeeded') return status;
  return launched && status === 'cancelled' ? 'stopped' : 'waiting';
}
