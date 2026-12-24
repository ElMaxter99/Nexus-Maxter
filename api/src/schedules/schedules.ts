import { and, asc, eq, ne, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  components,
  environmentNames,
  environments,
  operations,
  projects,
  schedules,
} from '../db/schema';
import { nextRun, repetitions, type Timetable } from '../domain/calendar';
import { componentLabel } from '../domain/names';
import { Problem } from '../http/problem';
import { readNumbers } from '../operations/numbers';
import type { Services } from '../services';

export const GRACE_MINUTES = 30;

export type Schedule = typeof schedules.$inferSelect;

const release = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('version'),
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    version: z.string().trim().min(1).max(100).nullable(),
  }),
  z.object({ kind: z.literal('branch'), branch: z.string().trim().min(1).max(255) }),
]);

export const scheduleRequest = z.object({
  componentId: z.string().min(1).max(100),
  environment: z.enum(environmentNames),
  release,
  date: z.iso.date(),
  time: z.iso.time({ precision: -1 }),
  repeat: z.enum(repetitions),
  requireCi: z.boolean(),
  requirePre: z.boolean(),
  requireIdle: z.boolean(),
  requireApproval: z.boolean(),
  confirmation: z.string().max(20).optional(),
});

type ScheduleRequest = Omit<z.infer<typeof scheduleRequest>, 'confirmation'>;

export async function listSchedules(services: Services, userId: string) {
  const found = await readSchedules(services, userId, ne(schedules.status, 'done'));
  return Promise.all(found.map((row) => describe(services, row)));
}

export async function describeSchedule(services: Services, userId: string, id: string) {
  const [found] = await readSchedules(services, userId, eq(schedules.id, id));
  if (!found) throw new Problem('notFound');
  return describe(services, found);
}

async function readSchedules({ database }: Services, userId: string, condition: SQL) {
  return database
    .select({
      schedule: schedules,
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
    branch,
    commit,
    version,
    lastRunAt,
    lastDeploymentId,
    ...rest
  } = schedule;
  const { status, blockedBy, nextRunAt } = schedule;
  const waiting = status === 'active' && blockedBy.length > 0 && nextRunAt <= services.now();
  return {
    ...rest,
    component: componentLabel(project, component),
    target,
    release: commit
      ? { kind: 'version', commit, version, number: await numberOf(services, target, schedule) }
      : { kind: 'branch', branch },
    waitingUntil: waiting ? graceEnd(schedule) : null,
    lastRun: lastRunAt && {
      at: lastRunAt,
      outcome: lastDeploymentId ? outcome : ('blocked' as const),
      operationId: lastDeploymentId,
    },
    checksUrl: blockedBy.includes('ciFailed') ? checksUrl(repository, schedule) : null,
  };
}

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

export function graceEnd({ nextRunAt }: Pick<Schedule, 'nextRunAt'>) {
  return new Date(nextRunAt.getTime() + GRACE_MINUTES * 60_000);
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
  return change(services, schedule, await toValues(services, schedule.userId, request));
}

export async function pauseSchedule(services: Services, schedule: Schedule) {
  if (schedule.status !== 'active') throw new Problem('alreadyDone');
  return change(services, schedule, { status: 'paused' });
}

export async function resumeSchedule(services: Services, schedule: Schedule) {
  if (schedule.status !== 'paused') throw new Problem('alreadyDone');
  return change(services, schedule, activation(schedule, services.now()));
}

export async function deleteSchedule({ database }: Services, { userId, id }: Schedule) {
  await database.delete(schedules).where(and(eq(schedules.userId, userId), eq(schedules.id, id)));
}

export async function getSchedule({ database }: Services, userId: string, id: string) {
  const [schedule] = await database
    .select()
    .from(schedules)
    .where(and(eq(schedules.userId, userId), eq(schedules.id, id)));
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
  { database, now }: Services,
  userId: string,
  { release, ...request }: ScheduleRequest,
) {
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
  return {
    ...request,
    branch: release.kind === 'branch' ? release.branch : null,
    commit: release.kind === 'version' ? release.commit : null,
    version: release.kind === 'version' ? release.version : null,
    ...activation(request, now()),
  };
}

function activation(timetable: Timetable, now: Date) {
  const next = nextRun(timetable, now);
  if (!next) throw new Problem('invalidRequest', { reason: 'past' });
  return { status: 'active' as const, nextRunAt: next, attemptAt: next, blockedBy: [] };
}
