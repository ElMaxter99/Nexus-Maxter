import { and, asc, eq, lte } from 'drizzle-orm';
import { describeNotDeployed } from '../alerts/describe';
import { sendAlert } from '../alerts/outbox';
import { schedules, users } from '../db/schema';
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
import type { Services } from '../services';
import { rulesFor } from './rules';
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

export type DeploymentGateway = {
  findStarted: (services: Services, userId: string, key: string) => Promise<string | null>;
  start: (
    services: Services,
    request: DeploymentRequest,
    judge: (facts: DeploymentFacts) => Verdict,
  ) => Promise<Outcome>;
};

const MINUTE = 60_000;
const LEASE_MINUTES = 5;
// A Worker on the free plan can make 50 external requests per run and each start takes about 12.
const BATCH = 2;

export async function runDueSchedules(services: Services, gateway: DeploymentGateway) {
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
    .limit(BATCH);

  for (const { schedule } of due) {
    const claimed = await claim(services, schedule);
    if (claimed) await record(services, claimed, await attempt(services, gateway, claimed));
  }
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
): Promise<Outcome> {
  const { userId, componentId, environment, nextRunAt } = schedule;
  const idempotencyKey = `schedule:${schedule.id}:${nextRunAt.getTime()}`;
  try {
    const started = await gateway.findStarted(services, userId, idempotencyKey);
    if (started) return { kind: 'started', deploymentId: started };
    if (services.now() > graceEnd(schedule)) return blocked('missed');

    const conditions = withRules(schedule, await rulesFor(services, userId, componentId));
    return await gateway.start(
      services,
      {
        userId,
        componentId,
        environment,
        ref: schedule.branch ?? schedule.version ?? schedule.commit ?? '',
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

async function record(services: Services, schedule: Schedule, outcome: Outcome) {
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
  const next = schedule.repeat === 'once' ? null : nextRun(schedule, time);
  const [recorded] = await database
    .update(schedules)
    .set({
      blockedBy: started ? [] : outcome.blockers,
      lastRunAt: started ? time : schedule.nextRunAt,
      lastDeploymentId: started ? outcome.deploymentId : null,
      ...(next
        ? { nextRunAt: next, attemptAt: next }
        : { status: started ? ('done' as const) : ('blocked' as const) }),
    })
    .where(unchanged(schedule))
    .returning();
  if (recorded && !started) {
    await alertNotDeployed(services, schedule, outcome.blockers).catch(console.error);
  }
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
