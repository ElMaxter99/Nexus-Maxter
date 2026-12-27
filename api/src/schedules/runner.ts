import { and, asc, eq, lte, ne } from 'drizzle-orm';
import { describeNotDeployed } from '../alerts/describe';
import { sendAlert } from '../alerts/outbox';
import { scheduleRuns, schedules, users } from '../db/schema';
import { nextRun } from '../domain/calendar';
import {
  type Blocker,
  type DeploymentFacts,
  type EnvironmentName,
  evaluate,
  type Verdict,
  withRules,
} from '../domain/rules';
import { getEnvironment } from '../operations/components';
import { retiredCommits } from '../operations/retired';
import type { Services } from '../services';
import { describeLatest } from '../versions/rehearsal';
import { rulesFor } from './rules';
import { advanceRun, openRun } from './runs';
import { graceEnd, type Schedule } from './schedules';

export type DeploymentRequest = {
  userId: string;
  componentId: string;
  environment: EnvironmentName;
  ref: string;
  expectedCommit: string | null;
  requiresApproval: boolean;
  idempotencyKey: string;
};
export type Outcome =
  Exclude<Verdict, { kind: 'allowed' }> | { kind: 'started'; deploymentId: string };
type Ending = Outcome | { kind: 'unchanged' };

export type DeploymentGateway = {
  findStarted: (services: Services, userId: string, key: string) => Promise<string | null>;
  start: (
    services: Services,
    request: DeploymentRequest,
    judge: (facts: DeploymentFacts) => Verdict | Promise<Verdict>,
  ) => Promise<Outcome>;
};

const MINUTE = 60_000;
const LEASE_MINUTES = 5;
// A Worker on the free plan can make 50 external requests per run and each start takes about 12.
const BATCH = 2;

export async function runDueSchedules(services: Services, gateway: DeploymentGateway) {
  const advanced = await advanceDueRun(services, gateway);
  const { database, now } = services;
  const due = await database
    .select({ schedule: schedules })
    .from(schedules)
    .innerJoin(users, eq(users.id, schedules.userId))
    .where(
      and(
        eq(schedules.status, 'active'),
        lte(schedules.attemptAt, now()),
        eq(users.status, 'active'),
      ),
    )
    .orderBy(asc(schedules.attemptAt))
    .limit(BATCH - advanced);

  for (const { schedule } of due) {
    const claimed = await claim(services, schedule);
    if (!claimed) continue;
    if (claimed.action === 'deploy') {
      await record(services, claimed, await attempt(services, gateway, claimed));
    } else {
      const run = await openRun(services, claimed);
      if (run) await advanceRun(services, gateway, claimed, run);
    }
  }
}

/** The versions that are already on their way, one at a time to stay within the limit. */
async function advanceDueRun(services: Services, gateway: DeploymentGateway) {
  const [due] = await services.database
    .select({ schedule: schedules, run: scheduleRuns })
    .from(scheduleRuns)
    .innerJoin(
      schedules,
      and(eq(schedules.userId, scheduleRuns.userId), eq(schedules.id, scheduleRuns.scheduleId)),
    )
    .innerJoin(users, eq(users.id, scheduleRuns.userId))
    .where(
      and(
        lte(scheduleRuns.attemptAt, services.now()),
        ne(schedules.status, 'paused'),
        eq(users.status, 'active'),
      ),
    )
    .orderBy(asc(scheduleRuns.attemptAt))
    .limit(1);
  if (!due) return 0;
  await advanceRun(services, gateway, due.schedule, due.run);
  return 1;
}

async function claim({ database, now }: Services, schedule: Schedule) {
  const [claimed] = await database
    .update(schedules)
    .set({ attemptAt: new Date(now().getTime() + LEASE_MINUTES * MINUTE) })
    .where(unchanged(schedule))
    .returning();
  return claimed;
}

async function attempt(
  services: Services,
  gateway: DeploymentGateway,
  schedule: Schedule,
): Promise<Ending> {
  const { userId, componentId, environment, nextRunAt } = schedule;
  const idempotencyKey = `schedule:${schedule.id}:${nextRunAt.getTime()}`;
  try {
    const started = await gateway.findStarted(services, userId, idempotencyKey);
    if (started) return { kind: 'started', deploymentId: started };
    if (services.now() > graceEnd(schedule)) return blocked('missed');

    const latest = schedule.latest ? await undeployedTag(services, schedule) : null;
    if (schedule.latest && !latest) return { kind: 'unchanged' };
    const conditions = withRules(schedule, await rulesFor(services, userId, componentId));
    return await gateway.start(
      services,
      {
        userId,
        componentId,
        environment,
        ref: latest ?? schedule.branch ?? schedule.version ?? schedule.commit ?? '',
        expectedCommit: schedule.commit,
        requiresApproval: schedule.requireApproval,
        idempotencyKey,
      },
      (facts) => evaluate(environment, conditions, facts, services.now()),
    );
  } catch (error) {
    console.error('Scheduled deployment could not start', error);
    return { kind: 'waiting', blockers: ['unavailable'] };
  }
}

/** The last version, unless it is the one there or the one that was taken back. */
async function undeployedTag(
  services: Services,
  { userId, componentId, environment: name }: Schedule,
) {
  const [{ environment }, next] = await Promise.all([
    getEnvironment(services, userId, componentId, name),
    describeLatest(services, userId, componentId),
  ]);
  if (!next || next.tag === environment.deployedVersion) return null;
  if (next.commit === environment.deployedCommit) return null;
  const retired = await retiredCommits(services, environment);
  return retired.has(next.commit) ? null : next.tag;
}

async function record(services: Services, schedule: Schedule, outcome: Ending) {
  const { database, now } = services;
  const time = now();
  const retryAt = new Date(time.getTime() + MINUTE);
  if (outcome.kind === 'waiting' && retryAt <= graceEnd(schedule)) {
    await database
      .update(schedules)
      .set({ attemptAt: retryAt, blockedBy: outcome.blockers })
      .where(unchanged(schedule));
    return;
  }

  const started = outcome.kind === 'started';
  const blockers = 'blockers' in outcome ? outcome.blockers : [];
  const next = schedule.repeat === 'once' ? null : nextRun(schedule, time);
  const [recorded] = await database
    .update(schedules)
    .set({
      blockedBy: blockers,
      lastRunAt: started ? time : schedule.nextRunAt,
      lastDeploymentId: started ? outcome.deploymentId : null,
      ...(next
        ? { nextRunAt: next, attemptAt: next }
        : { status: blockers.length > 0 ? ('blocked' as const) : ('done' as const) }),
    })
    .where(unchanged(schedule))
    .returning();
  if (!recorded) return;
  await keep(services, schedule, outcome).catch(console.error);
  if (blockers.length > 0) {
    await alertNotDeployed(services, schedule, blockers).catch(console.error);
  }
}

/** Leaves in the history how a deployment went. */
async function keep({ database, now }: Services, schedule: Schedule, outcome: Ending) {
  const { userId, id: scheduleId, componentId, environment, branch, version, commit } = schedule;
  const statuses = { started: 'launched', unchanged: 'unchanged' } as const;
  await database
    .insert(scheduleRuns)
    .values({
      userId,
      id: crypto.randomUUID(),
      scheduleId,
      componentId,
      action: 'deploy',
      environment,
      content: branch ?? version ?? commit?.slice(0, 7) ?? null,
      status: outcome.kind in statuses ? statuses[outcome.kind as keyof typeof statuses] : 'failed',
      plannedAt: schedule.nextRunAt,
      startedAt: now(),
      operationId: outcome.kind === 'started' ? outcome.deploymentId : null,
      reason: 'blockers' in outcome ? (outcome.blockers[0] ?? null) : null,
    })
    .onConflictDoNothing();
}

async function alertNotDeployed(services: Services, schedule: Schedule, blockers: Blocker[]) {
  const { userId, componentId, environment } = schedule;
  const place = await getEnvironment(services, userId, componentId, environment);
  await sendAlert(services, await describeNotDeployed(services, place, schedule, blockers));
}

function unchanged({ userId, id, attemptAt }: Schedule) {
  return and(
    eq(schedules.userId, userId),
    eq(schedules.id, id),
    eq(schedules.status, 'active'),
    eq(schedules.attemptAt, attemptAt),
  );
}

function blocked(blocker: Blocker): Outcome {
  return { kind: 'blocked', blockers: [blocker] };
}
