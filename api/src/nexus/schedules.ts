import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { nexusRuns, nexusSchedules, scheduleLevels } from '../db/schema';
import { laterThatDay, nextRun, repetitions, type Timetable } from '../domain/calendar';
import { isNewer } from '../domain/nexus-versions';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { isOfficial } from './access';

export type NexusSchedule = typeof nexusSchedules.$inferSelect;
export type NexusRun = typeof nexusRuns.$inferSelect;

const SHOWN_RUNS = 5;
const PENDING = ['creating', 'approval', 'waiting'] as const;
const UNFINISHED: NexusRun['status'][] = [...PENDING, 'deploying'];

const time = z.iso.time({ precision: -1 });
const base = z.object({
  date: z.iso.date(),
  time,
  repeat: z.enum(repetitions),
  requireIdle: z.boolean(),
  requireApproval: z.boolean(),
});
const level = z.enum(scheduleLevels);

export const nexusScheduleRequest = z
  .discriminatedUnion('action', [
    base.extend({ action: z.literal('create'), level }),
    base.extend({ action: z.literal('both'), level, deployTime: time }),
    base.extend({ action: z.literal('deploy') }),
  ])
  .refine((request) => request.action !== 'both' || request.deployTime > request.time);

type NexusScheduleRequest = z.infer<typeof nexusScheduleRequest>;

export async function listNexusSchedules(services: Services) {
  const [schedules, runs] = await Promise.all([
    services.database
      .select()
      .from(nexusSchedules)
      .orderBy(asc(nexusSchedules.nextRunAt), asc(nexusSchedules.id)),
    services.database.select().from(nexusRuns).orderBy(desc(nexusRuns.plannedAt)),
  ]);
  return schedules
    .map((schedule) => {
      const run = runs.find(({ scheduleId }) => scheduleId === schedule.id);
      return { ...schedule, run: run ? describeRun(services, run) : null };
    })
    .filter(
      ({ status, run }) =>
        status !== 'done' || run?.unfinished || run?.state === 'failed' || run?.state === 'review',
    );
}

export async function describeNexusSchedule(services: Services, id: string) {
  const [schedule, runs] = await Promise.all([
    getNexusSchedule(services, id),
    services.database
      .select()
      .from(nexusRuns)
      .where(eq(nexusRuns.scheduleId, id))
      .orderBy(desc(nexusRuns.plannedAt))
      .limit(SHOWN_RUNS + 1),
  ]);
  const [run = null, ...past] = runs.map((one) => describeRun(services, one));
  return { ...schedule, run, runs: past };
}

/** Nexus went back when what is installed is older than what it deployed. */
export function describeRun({ release }: Services, run: NexusRun) {
  const { scheduleId: _, startedAt, attemptAt, approved, status, version, ...rest } = run;
  const retired = status === 'deployed' && version && isNewer(version, release.version);
  return {
    ...rest,
    version,
    state: retired ? ('retired' as const) : status,
    url:
      run.deploymentId && release.repository
        ? `https://github.com/${release.repository}/actions/runs/${run.deploymentId}`
        : null,
    installed: version === release.version,
    unfinished: UNFINISHED.includes(status),
  };
}

export async function getNexusSchedule({ database }: Services, id: string) {
  const [schedule] = await database.select().from(nexusSchedules).where(eq(nexusSchedules.id, id));
  if (!schedule) throw new Problem('notFound');
  return schedule;
}

export async function createNexusSchedule(services: Services, request: NexusScheduleRequest) {
  const id = crypto.randomUUID();
  await services.database
    .insert(nexusSchedules)
    .values({ id, createdAt: services.now(), ...toValues(services, request) });
  return id;
}

export async function updateNexusSchedule(
  services: Services,
  { id }: NexusSchedule,
  request: NexusScheduleRequest,
) {
  const values = toValues(services, request);
  await retime(services, id, values.deployTime);
  await change(services, id, values);
}

export async function pauseNexusSchedule(services: Services, { id, status }: NexusSchedule) {
  if (status !== 'active') throw new Problem('alreadyDone');
  await change(services, id, { status: 'paused' });
}

export async function resumeNexusSchedule(services: Services, schedule: NexusSchedule) {
  if (schedule.status !== 'paused') throw new Problem('alreadyDone');
  await change(services, schedule.id, activation(schedule, services.now()));
}

export async function deleteNexusSchedule({ database }: Services, { id }: NexusSchedule) {
  await database
    .update(nexusRuns)
    .set({ status: 'skipped', attemptAt: null })
    .where(and(eq(nexusRuns.scheduleId, id), inArray(nexusRuns.status, [...PENDING, 'review'])));
  await database.delete(nexusSchedules).where(eq(nexusSchedules.id, id));
}

const change = (
  { database }: Services,
  id: string,
  values: Partial<typeof nexusSchedules.$inferInsert>,
) => database.update(nexusSchedules).set(values).where(eq(nexusSchedules.id, id));

const pendingRunOf = (scheduleId: string) =>
  and(eq(nexusRuns.scheduleId, scheduleId), inArray(nexusRuns.status, [...PENDING]));

/** A version that is already created keeps up with the new time of its schedule. */
async function retime({ database }: Services, scheduleId: string, deployTime: string | null) {
  const [run] = await database.select().from(nexusRuns).where(pendingRunOf(scheduleId));
  if (!run?.deployAt || run.status === 'approval') return;
  const deployAt = deployTime && laterThatDay(run.plannedAt, deployTime);
  const stopped = run.createdVersionAt ? 'created' : 'skipped';
  await database
    .update(nexusRuns)
    .set(
      deployAt
        ? {
            deployAt,
            ...(run.status === 'waiting' && { startedAt: deployAt, attemptAt: deployAt }),
          }
        : { status: stopped, attemptAt: null },
    )
    .where(eq(nexusRuns.id, run.id));
}

function toValues(services: Services, request: NexusScheduleRequest) {
  if (request.action !== 'deploy' && !isOfficial(services)) throw new Problem('notSupported');
  return {
    ...request,
    level: request.action === 'deploy' ? null : request.level,
    deployTime: request.action === 'both' ? request.deployTime : null,
    ...activation(request, services.now()),
  };
}

function activation(timetable: Timetable, now: Date) {
  const next = nextRun(timetable, now);
  if (!next) throw new Problem('invalidRequest', { reason: 'past' });
  return { status: 'active' as const, nextRunAt: next };
}
