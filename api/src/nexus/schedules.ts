import { and, asc, desc, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { nexusRuns, nexusSchedules, scheduleLevels } from '../db/schema';
import {
  type DeploymentRules,
  nextRun,
  nextTime,
  repetitions,
  type Timetable,
} from '../domain/calendar';
import { isNewer } from '../domain/nexus-versions';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { isOfficial } from './access';
import { getNexusRules, plannedFor } from './rules';
import type { Author } from './steps';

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
    base.extend({
      action: z.literal('both'),
      level,
      deployTime: time,
      deployDay: z.int().min(1).max(7).nullable().default(null),
    }),
    base.extend({ action: z.literal('deploy') }),
  ])
  .refine(
    (request) =>
      request.action !== 'both' || request.deployDay || request.deployTime > request.time,
  );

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
      const run = mainOf(runs.filter(({ scheduleId }) => scheduleId === schedule.id));
      return { ...schedule, run: run ? describeRun(services, run) : null };
    })
    .filter(
      ({ status, run }) =>
        status !== 'done' || run?.unfinished || run?.state === 'failed' || run?.state === 'review',
    );
}

export async function describeNexusSchedule(services: Services, id: string) {
  const [schedule, runs, rules] = await Promise.all([
    getNexusSchedule(services, id),
    services.database
      .select()
      .from(nexusRuns)
      .where(eq(nexusRuns.scheduleId, id))
      .orderBy(desc(nexusRuns.plannedAt)),
    getNexusRules(services),
  ]);
  const main = mainOf(runs);
  const past = runs.filter((run) => run !== main).slice(0, SHOWN_RUNS);
  return {
    ...schedule,
    run: main ? describeRun(services, main) : null,
    runs: past.map((run) => describeRun(services, run)),
    rules,
    next: momentsOf(schedule, schedule.nextRunAt, rules),
  };
}

/** Something may still wait for its day after others have ended without anything new. */
export const mainOf = (latestFirst: NexusRun[]) =>
  latestFirst.find(({ status }) => UNFINISHED.includes(status)) ??
  latestFirst.find(isLooking) ??
  latestFirst[0];

/** It had nothing to create, and at the time to deploy it looks for what others have created. */
export const isLooking = ({ status, attemptAt }: NexusRun) =>
  status === 'unchanged' && attemptAt !== null;

type Plan = Pick<NexusSchedule, 'action' | 'deployTime' | 'deployDay'>;

export function momentsOf(
  { action, deployTime, deployDay }: Plan,
  start: Date,
  rules: DeploymentRules,
) {
  const createAt = action === 'deploy' ? null : start;
  const wanted = deployTime ? nextTime(deployTime, deployDay, start) : start;
  return action === 'create'
    ? { createAt, deployAt: null, movedFrom: null, movedBy: null }
    : { createAt, ...plannedFor(wanted, rules) };
}

/** What a schedule would do the first time, before saving it. */
export async function previewNexusSchedule(services: Services, request: NexusScheduleRequest) {
  const { nextRunAt, ...plan } = toValues(services, request);
  return momentsOf(plan, nextRunAt, await getNexusRules(services));
}

/** Nexus went back when what is installed is older than what it deployed. */
export function describeRun({ release }: Services, run: NexusRun) {
  const { scheduleId: _, startedAt, attemptAt, approved, status, version, ...rest } = run;
  const retired = status === 'deployed' && version && isNewer(version, release.version);
  return {
    ...rest,
    version,
    state: retired ? ('retired' as const) : isLooking(run) ? ('looking' as const) : status,
    url:
      run.deploymentId && release.repository
        ? `https://github.com/${release.repository}/actions/runs/${run.deploymentId}`
        : null,
    installed: version === release.version,
    unfinished: UNFINISHED.includes(status) || isLooking(run),
  };
}

export async function getNexusSchedule({ database }: Services, id: string) {
  const [schedule] = await database.select().from(nexusSchedules).where(eq(nexusSchedules.id, id));
  if (!schedule) throw new Problem('notFound');
  return schedule;
}

export async function createNexusSchedule(
  services: Services,
  request: NexusScheduleRequest,
  { id: userId, username }: Author,
) {
  const id = crypto.randomUUID();
  await services.database
    .insert(nexusSchedules)
    .values({ id, userId, username, createdAt: services.now(), ...toValues(services, request) });
  return id;
}

export async function updateNexusSchedule(
  services: Services,
  { id }: NexusSchedule,
  request: NexusScheduleRequest,
) {
  const values = toValues(services, request);
  await retime(services, id, values);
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
  await database
    .update(nexusRuns)
    .set({ attemptAt: null })
    .where(and(eq(nexusRuns.scheduleId, id), eq(nexusRuns.status, 'unchanged')));
  await database.delete(nexusSchedules).where(eq(nexusSchedules.id, id));
}

const change = (
  { database }: Services,
  id: string,
  values: Partial<typeof nexusSchedules.$inferInsert>,
) => database.update(nexusSchedules).set(values).where(eq(nexusSchedules.id, id));

const pendingRunsOf = (scheduleId: string) =>
  and(
    eq(nexusRuns.scheduleId, scheduleId),
    or(
      inArray(nexusRuns.status, [...PENDING]),
      and(eq(nexusRuns.status, 'unchanged'), isNotNull(nexusRuns.attemptAt)),
    ),
  );

/** The versions that are already created keep up with the new time of their schedule. */
async function retime(
  services: Services,
  scheduleId: string,
  { deployTime, deployDay }: Omit<Plan, 'action'>,
) {
  const { database, now } = services;
  const [runs, rules] = await Promise.all([
    database.select().from(nexusRuns).where(pendingRunsOf(scheduleId)),
    getNexusRules(services),
  ]);
  for (const run of runs) {
    if (!run.deployAt || run.status === 'approval') continue;
    if (run.action === 'deploy' && !deployTime) continue;
    const after = new Date(Math.max(run.plannedAt.getTime(), now().getTime()));
    const planned = deployTime && plannedFor(nextTime(deployTime, deployDay, after), rules);
    const isUnchanged = run.status === 'unchanged';
    const stopped = run.createdVersionAt ? 'created' : isUnchanged ? 'unchanged' : 'skipped';
    await database
      .update(nexusRuns)
      .set(
        planned
          ? {
              ...planned,
              ...((run.status === 'waiting' || isUnchanged) && {
                startedAt: planned.deployAt,
                attemptAt: planned.deployAt,
              }),
            }
          : { status: stopped, attemptAt: null },
      )
      .where(eq(nexusRuns.id, run.id));
  }
}

function toValues(services: Services, request: NexusScheduleRequest) {
  if (request.action !== 'deploy' && !isOfficial(services)) throw new Problem('notSupported');
  return {
    ...request,
    level: request.action === 'deploy' ? null : request.level,
    deployTime: request.action === 'both' ? request.deployTime : null,
    deployDay: request.action === 'both' ? request.deployDay : null,
    ...activation(request, services.now()),
  };
}

function activation(timetable: Timetable, now: Date) {
  const next = nextRun(timetable, now);
  if (!next) throw new Problem('invalidRequest', { reason: 'past' });
  return { status: 'active' as const, nextRunAt: next };
}
