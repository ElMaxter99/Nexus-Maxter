import { and, asc, eq, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  components,
  environmentNames,
  environments,
  operations,
  projects,
  scheduleLevels,
  scheduleRuns,
  schedules,
} from '../db/schema';
import { laterThatDay, nextRun, repetitions, type Timetable } from '../domain/calendar';
import { componentLabel } from '../domain/names';
import { Problem } from '../http/problem';
import { readNumbers } from '../operations/numbers';
import type { Services } from '../services';
import { deploysWithTag, findSettings } from '../versions/settings';
import { openingFor } from './closed-times';
import { currentRuns, describeRun, retimeRun } from './run-description';

export const GRACE_MINUTES = 30;

export type Schedule = typeof schedules.$inferSelect;

const release = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('version'),
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    version: z.string().trim().min(1).max(100).nullable(),
  }),
  z.object({ kind: z.literal('branch'), branch: z.string().trim().min(1).max(255) }),
  z.object({ kind: z.literal('latest') }),
]);
const time = z.iso.time({ precision: -1 });

const base = z.object({
  componentId: z.string().min(1).max(100),
  environment: z.enum(environmentNames),
  date: z.iso.date(),
  time,
  repeat: z.enum(repetitions),
  requireCi: z.boolean(),
  requirePre: z.boolean(),
  requireIdle: z.boolean(),
  requireApproval: z.boolean(),
  confirmation: z.string().max(20).optional(),
});
const pro = z.literal('pro');
const level = z.enum(scheduleLevels);

export const scheduleRequest = z
  .union([
    base.extend({ action: z.literal('create'), environment: pro, level }),
    base.extend({
      action: z.literal('both'),
      environment: pro,
      level,
      /** Without it, the tag is what deploys. */
      deployTime: time.nullable(),
    }),
    base.extend({ action: z.literal('deploy').default('deploy'), release }),
  ])
  .refine(
    (request) =>
      request.action !== 'both' || !request.deployTime || request.deployTime > request.time,
  );

type ScheduleRequest = z.infer<typeof scheduleRequest>;

export async function listSchedules(services: Services, userId: string) {
  const [found, runs] = await Promise.all([
    readSchedules(services, userId, isNull(schedules.deletedAt)),
    currentRuns(services, userId),
  ]);
  return Promise.all(
    found
      .map((row) => ({ row, run: runs.get(row.schedule.id) ?? null }))
      .filter(({ row, run }) => row.schedule.status !== 'done' || run?.unfinished)
      .map(async ({ row, run }) => ({ ...(await describe(services, row)), run })),
  );
}

export async function describeSchedule(services: Services, userId: string, id: string) {
  const [found] = await readSchedules(
    services,
    userId,
    and(eq(schedules.id, id), isNull(schedules.deletedAt)),
  );
  if (!found) throw new Problem('notFound');
  return { ...(await describe(services, found)), ...(await describeRun(services, found.schedule)) };
}

/** The schedule that a run comes from, even if it has been deleted since then. */
export async function describeOwner(services: Services, userId: string, id: string) {
  const [found] = await readSchedules(services, userId, eq(schedules.id, id));
  if (!found) throw new Problem('notFound');
  return {
    ...(await describe(services, found)),
    projectId: found.projectId,
    deleted: found.schedule.deletedAt !== null,
  };
}

async function readSchedules({ database }: Services, userId: string, condition?: SQL) {
  return database
    .select({
      schedule: schedules,
      projectId: projects.id,
      project: projects.name,
      component: components.name,
      target: components.target,
      repository: components.repository,
      outcome: operations.status,
    })
    .from(schedules)
    .innerJoin(
      components,
      and(eq(components.userId, schedules.userId), eq(components.id, schedules.componentId)),
    )
    .innerJoin(
      projects,
      and(eq(projects.userId, components.userId), eq(projects.id, components.projectId)),
    )
    .leftJoin(
      operations,
      and(eq(operations.userId, schedules.userId), eq(operations.id, schedules.lastDeploymentId)),
    )
    .where(and(eq(schedules.userId, userId), condition))
    .orderBy(asc(schedules.nextRunAt), asc(schedules.id));
}

type FoundSchedule = Awaited<ReturnType<typeof readSchedules>>[number];

async function describe(
  services: Services,
  { schedule, project, component, target, repository, outcome }: FoundSchedule,
) {
  const {
    userId: _,
    attemptAt,
    movedTo,
    branch,
    commit,
    version,
    latest,
    lastRunAt,
    lastDeploymentId,
    deletedAt,
    ...rest
  } = schedule;
  const { status, blockedBy, nextRunAt } = schedule;
  const lastOutcome = blockedBy.length > 0 ? ('blocked' as const) : ('unchanged' as const);
  const waiting = status === 'active' && blockedBy.length > 0 && nextRunAt <= services.now();
  return {
    ...rest,
    component: componentLabel(project, component),
    target,
    release: await releaseOf(services, target, schedule),
    waitingUntil: waiting
      ? movedTo && movedTo > services.now()
        ? movedTo
        : graceEnd(schedule)
      : null,
    lastRun: lastRunAt && {
      at: lastRunAt,
      outcome: lastDeploymentId ? outcome : lastOutcome,
      operationId: lastDeploymentId,
    },
    checksUrl: blockedBy.includes('ciFailed') ? checksUrl(repository, schedule) : null,
  };
}

async function releaseOf(
  services: Services,
  target: FoundSchedule['target'],
  schedule: Schedule,
): Promise<ScheduleRelease | null> {
  const { action, latest, branch, commit, version } = schedule;
  if (action !== 'deploy') return null;
  if (latest) return { kind: 'latest' };
  if (!commit) return { kind: 'branch', branch };
  return { kind: 'version', commit, version, number: await numberOf(services, target, schedule) };
}

type ScheduleRelease =
  | { kind: 'latest' }
  | { kind: 'branch'; branch: string | null }
  | { kind: 'version'; commit: string; version: string | null; number: number | null };

async function numberOf(
  services: Services,
  target: FoundSchedule['target'],
  { userId, componentId, environment, commit }: Schedule,
) {
  const component = { userId, id: componentId, target };
  return (await readNumbers(services, component, environment)).ofCommit(commit);
}

function checksUrl(repository: string, { commit, branch }: Schedule) {
  const base = `https://github.com/${repository}`;
  if (commit) return `${base}/commit/${commit}/checks`;
  return `${base}/actions?query=${encodeURIComponent(`branch:${branch}`)}`;
}

export function graceEnd({ nextRunAt, movedTo }: Pick<Schedule, 'nextRunAt' | 'movedTo'>) {
  return new Date((movedTo ?? nextRunAt).getTime() + GRACE_MINUTES * 60_000);
}

/** What a schedule would do the first time, before saving it. */
export async function previewSchedule(
  services: Services,
  userId: string,
  request: ScheduleRequest,
) {
  const { nextRunAt } = activation(request, services.now());
  if (request.action === 'create') {
    return { createAt: nextRunAt, deployAt: null, movedFrom: null, movedBy: null };
  }
  const deployTime = request.action === 'both' ? request.deployTime : null;
  const wanted = deployTime ? laterThatDay(nextRunAt, deployTime) : nextRunAt;
  const { at, movedBy } = await openingFor(services, { ...request, userId }, wanted);
  const createAt = deployTime ? nextRunAt : at;
  return {
    createAt: request.action === 'both' ? createAt : null,
    deployAt: at,
    movedFrom: movedBy && wanted,
    movedBy,
  };
}

export async function createSchedule(services: Services, userId: string, request: ScheduleRequest) {
  const values = await toValues(services, userId, request);
  const id = crypto.randomUUID();
  await services.database
    .insert(schedules)
    .values({ userId, id, createdAt: services.now(), ...values });
  return describeSchedule(services, userId, id);
}

export async function updateSchedule(
  services: Services,
  schedule: Schedule,
  request: ScheduleRequest,
) {
  const values = await toValues(services, schedule.userId, request);
  await retimeRun(services, schedule, values);
  return change(services, schedule, values);
}

export async function pauseSchedule(services: Services, schedule: Schedule) {
  if (schedule.status !== 'active') throw new Problem('alreadyDone');
  return change(services, schedule, { status: 'paused' });
}

export async function resumeSchedule(services: Services, schedule: Schedule) {
  if (schedule.status !== 'paused') throw new Problem('alreadyDone');
  return change(services, schedule, activation(schedule, services.now()));
}

/** What it has done stays in the history. */
export async function deleteSchedule({ database, now }: Services, { userId, id }: Schedule) {
  await database
    .update(schedules)
    .set({ status: 'done', deletedAt: now() })
    .where(and(eq(schedules.userId, userId), eq(schedules.id, id)));
  await database
    .update(scheduleRuns)
    .set({ attemptAt: null })
    .where(
      and(
        eq(scheduleRuns.userId, userId),
        eq(scheduleRuns.scheduleId, id),
        eq(scheduleRuns.status, 'unchanged'),
      ),
    );
  await database
    .update(scheduleRuns)
    .set({ status: 'skipped', attemptAt: null })
    .where(
      and(
        eq(scheduleRuns.userId, userId),
        eq(scheduleRuns.scheduleId, id),
        or(isNotNull(scheduleRuns.attemptAt), inArray(scheduleRuns.status, ['approval', 'review'])),
      ),
    );
}

export async function getSchedule({ database }: Services, userId: string, id: string) {
  const [schedule] = await database
    .select()
    .from(schedules)
    .where(and(eq(schedules.userId, userId), eq(schedules.id, id), isNull(schedules.deletedAt)));
  if (!schedule) throw new Problem('notFound');
  return schedule;
}

async function change(
  services: Services,
  { userId, id }: Schedule,
  values: Partial<typeof schedules.$inferInsert>,
) {
  const [changed] = await services.database
    .update(schedules)
    .set(values)
    .where(and(eq(schedules.userId, userId), eq(schedules.id, id)))
    .returning();
  if (!changed) throw new Problem('notFound');
  return describeSchedule(services, userId, id);
}

async function toValues(
  services: Services,
  userId: string,
  { confirmation: _, ...request }: ScheduleRequest,
) {
  const { database, now } = services;
  const [environment] = await database
    .select({ name: environments.name })
    .from(environments)
    .where(
      and(
        eq(environments.userId, userId),
        eq(environments.componentId, request.componentId),
        eq(environments.name, request.environment),
      ),
    );
  if (!environment) throw new Problem('notFound');
  const next = activation(request, now());
  const nothing = { branch: null, commit: null, version: null, latest: false };
  if (request.action === 'deploy') {
    const { release, ...rest } = request;
    if (release.kind === 'latest') await requireSettings(services, userId, request.componentId);
    return {
      ...rest,
      ...nothing,
      level: null,
      deployTime: null,
      ...(release.kind === 'branch' && { branch: release.branch }),
      ...(release.kind === 'version' && { commit: release.commit, version: release.version }),
      ...(release.kind === 'latest' && { latest: true }),
      ...next,
    };
  }
  const deployTime = request.action === 'both' ? request.deployTime : null;
  const settings = await requireSettings(services, userId, request.componentId);
  if (!matchesTag({ ...request, deployTime }, settings)) {
    throw new Problem('notSupported', { reason: 'workflow' });
  }
  return { ...request, ...nothing, deployTime, ...next };
}

async function requireSettings(services: Services, userId: string, componentId: string) {
  const settings = await findSettings(services, userId, componentId);
  if (!settings) throw new Problem('notSupported', { reason: 'settings' });
  return settings;
}

/** A tag that deploys leaves no time between the version and its deployment. */
export function matchesTag(
  { action, deployTime }: Pick<Schedule, 'action' | 'deployTime'>,
  settings: { workflow: string },
) {
  return deploysWithTag(settings) === (action === 'both' && deployTime === null);
}

function activation(timetable: Timetable, now: Date) {
  const next = nextRun(timetable, now);
  if (!next) throw new Problem('invalidRequest', { reason: 'past' });
  return {
    status: 'active' as const,
    nextRunAt: next,
    attemptAt: next,
    movedTo: null,
    blockedBy: [],
  };
}
