import { and, asc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { components, environmentNames, environments, schedules } from '../db/schema';
import { nextRun, repetitions, type Timetable } from '../domain/calendar';
import { Problem } from '../http/problem';
import type { Services } from '../services';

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

export async function listSchedules({ database }: Services, userId: string) {
  const rows = await database
    .select({ schedule: schedules, componentName: components.name })
    .from(schedules)
    .innerJoin(
      components,
      and(eq(components.userId, schedules.userId), eq(components.id, schedules.componentId)),
    )
    .where(and(eq(schedules.userId, userId), ne(schedules.status, 'done')))
    .orderBy(asc(schedules.nextRunAt), asc(schedules.id));
  return rows.map(({ schedule, componentName }) => ({ ...visible(schedule), componentName }));
}

export async function createSchedule(services: Services, userId: string, request: ScheduleRequest) {
  const values = await toValues(services, userId, request);
  const [created] = await services.database
    .insert(schedules)
    .values({ userId, id: crypto.randomUUID(), createdAt: services.now(), ...values })
    .returning();
  if (!created) throw new Error('Schedule not stored');
  return visible(created);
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
  { database }: Services,
  { userId, id }: Schedule,
  values: Partial<typeof schedules.$inferInsert>,
) {
  const [changed] = await database
    .update(schedules)
    .set(values)
    .where(and(eq(schedules.userId, userId), eq(schedules.id, id)))
    .returning();
  if (!changed) throw new Problem('notFound');
  return visible(changed);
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

function visible({ userId: _, attemptAt: __, branch, commit, version, ...schedule }: Schedule) {
  return {
    ...schedule,
    release: commit ? { kind: 'version', commit, version } : { kind: 'branch', branch },
  };
}
