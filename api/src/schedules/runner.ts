import { and, asc, eq, lte } from 'drizzle-orm';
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
import type { Services } from '../services';
import { rulesFor } from './rules';
import type { Schedule } from './schedules';

export type DeploymentTarget = {
  userId: string;
  componentId: string;
  environment: EnvironmentName;
};
export type Release = { commit: string; version: string | null };
export type DeploymentRequest = DeploymentTarget &
  Release & { requiresApproval: boolean; idempotencyKey: string };

export type DeploymentGateway = {
  latest: (target: DeploymentTarget, branch: string) => Promise<Release>;
  facts: (target: DeploymentTarget, commit: string) => Promise<DeploymentFacts>;
  findStarted: (userId: string, idempotencyKey: string) => Promise<string | null>;
  start: (request: DeploymentRequest) => Promise<string>;
};

type Outcome = Exclude<Verdict, { kind: 'allowed' }> | { kind: 'started'; deploymentId: string };

const MINUTE = 60_000;
export const GRACE_MINUTES = 30;
const LEASE_MINUTES = 5;
const BATCH = 5;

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
  const target = { userId, componentId, environment };
  const idempotencyKey = `schedule:${schedule.id}:${nextRunAt.getTime()}`;
  try {
    const started = await gateway.findStarted(userId, idempotencyKey);
    if (started) return { kind: 'started', deploymentId: started };
    if (services.now().getTime() > graceEnd(schedule)) return blocked('missed');

    const release = schedule.commit
      ? { commit: schedule.commit, version: schedule.version }
      : await gateway.latest(target, schedule.branch ?? '');
    const [facts, rules] = await Promise.all([
      gateway.facts(target, release.commit),
      rulesFor(services, userId, componentId),
    ]);
    const verdict = evaluate(environment, withRules(schedule, rules), facts, services.now());
    if (verdict.kind !== 'allowed') return verdict;

    const deploymentId = await gateway.start({
      ...target,
      ...release,
      requiresApproval: schedule.requireApproval,
      idempotencyKey,
    });
    return { kind: 'started', deploymentId };
  } catch (error) {
    console.error('Scheduled deployment could not start', error);
    return { kind: 'waiting', blockers: ['unavailable'] };
  }
}

async function record({ database, now }: Services, schedule: Schedule, outcome: Outcome) {
  const time = now();
  const retryAt = new Date(time.getTime() + MINUTE);
  if (outcome.kind === 'waiting' && retryAt.getTime() <= graceEnd(schedule)) {
    await database
      .update(schedules)
      .set({ attemptAt: retryAt, blockedBy: outcome.blockers })
      .where(unchanged(schedule));
    return;
  }

  const started = outcome.kind === 'started';
  const next = schedule.repeat === 'once' ? null : nextRun(schedule, time);
  await database
    .update(schedules)
    .set({
      blockedBy: started ? [] : outcome.blockers,
      ...(started && { lastRunAt: time, lastDeploymentId: outcome.deploymentId }),
      ...(next
        ? { nextRunAt: next, attemptAt: next }
        : { status: started ? ('done' as const) : ('blocked' as const) }),
    })
    .where(unchanged(schedule));
}

function unchanged({ userId, id, attemptAt }: Schedule) {
  return and(
    eq(schedules.userId, userId),
    eq(schedules.id, id),
    eq(schedules.status, 'active'),
    eq(schedules.attemptAt, attemptAt),
  );
}

function graceEnd({ nextRunAt }: Schedule) {
  return nextRunAt.getTime() + GRACE_MINUTES * MINUTE;
}

function blocked(blocker: Blocker): Outcome {
  return { kind: 'blocked', blockers: [blocker] };
}
