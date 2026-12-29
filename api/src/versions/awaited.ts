import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import { describeNotCreated, labelOf } from '../alerts/describe';
import { sendAlert } from '../alerts/outbox';
import { recordActivity } from '../audit/activity';
import type { Device } from '../auth/sessions';
import { awaitedVersions, components, projects, users, versions } from '../db/schema';
import { isOverdue, leaseEnd, nextAttempt } from '../domain/awaited';
import { componentLabel } from '../domain/names';
import type { RunReason } from '../domain/rules';
import { Problem } from '../http/problem';
import { getComponent } from '../operations/components';
import { branchHead } from '../providers/github';
import type { Services } from '../services';
import { createVersion } from './creation';
import { advanceRehearsal, getVersion, type Version, versionToken } from './rehearsal';
import { deploysWithTag } from './settings';

type Awaited = typeof awaitedVersions.$inferSelect;
type Request = { userId: string; id: string; deployPre: boolean; device: Device };

const ciOf = ({ checks }: Version) => checks.find(({ name }) => name === 'ci')?.status;
const headOf = ({ heads, source, commit }: Version) => heads[source] ?? commit;

/** Leaves a rehearsed version ready to be created as soon as its CI passes. */
export async function awaitVersion(services: Services, { userId, id, deployPre, device }: Request) {
  const version = await getVersion(services, userId, id);
  if (version.status !== 'ready') throw new Problem('alreadyDone');
  const isBlocked = version.checks.some(
    ({ name, blocking, status }) =>
      blocking && status !== 'passed' && !(name === 'ci' && status === 'running'),
  );
  if (isBlocked) throw new Problem('checksFailed');
  const { componentId, tag } = version;
  const now = services.now();
  const values = {
    versionId: id,
    tag,
    commit: headOf(version),
    deployPre,
    status: 'waiting' as const,
    reason: null,
    ...device,
    createdAt: now,
    attemptAt: now,
  };
  await services.database
    .insert(awaitedVersions)
    .values({ userId, componentId, ...values })
    .onConflictDoUpdate({
      target: [awaitedVersions.userId, awaitedVersions.componentId],
      set: values,
    });
  const { component } = await getComponent(services, userId, componentId);
  await recordActivity(
    services,
    { userId, ...device },
    {
      action: 'schedule',
      summary: `${await labelOf(services, component)} ${tag} programada al pasar la CI`,
    },
  );
}

/** What was left waiting in a component, or how the last one ended. */
export async function findAwaited({ database }: Services, userId: string, componentId: string) {
  const [found] = await database
    .select()
    .from(awaitedVersions)
    .where(ofComponent(userId, componentId));
  return found ?? null;
}

export const isPending = (awaited: Awaited | null): awaited is Awaited =>
  awaited?.status === 'waiting' || awaited?.status === 'creating';

export async function listAwaited({ database }: Services, userId: string) {
  const found = await database
    .select({
      awaited: awaitedVersions,
      component: components,
      project: projects.name,
      workflow: versions.workflow,
    })
    .from(awaitedVersions)
    .innerJoin(
      components,
      and(
        eq(components.userId, awaitedVersions.userId),
        eq(components.id, awaitedVersions.componentId),
      ),
    )
    .innerJoin(
      projects,
      and(eq(projects.userId, components.userId), eq(projects.id, components.projectId)),
    )
    .innerJoin(
      versions,
      and(eq(versions.userId, awaitedVersions.userId), eq(versions.id, awaitedVersions.versionId)),
    )
    .where(
      and(
        eq(awaitedVersions.userId, userId),
        inArray(awaitedVersions.status, ['waiting', 'creating']),
      ),
    )
    .orderBy(asc(awaitedVersions.createdAt));
  return found.map(({ awaited, component, project, workflow }) => ({
    componentId: component.id,
    component: componentLabel(project, component.name),
    target: component.target,
    tag: awaited.tag,
    deploys: deploysWithTag({ workflow }),
    createdAt: awaited.createdAt,
  }));
}

/** Calls it off, or forgets how the last one ended. */
export async function forgetAwaited(services: Services, userId: string, componentId: string) {
  const { database } = services;
  const [forgotten] = await database
    .delete(awaitedVersions)
    .where(
      and(
        ofComponent(userId, componentId),
        inArray(awaitedVersions.status, ['waiting', 'created', 'failed']),
      ),
    )
    .returning();
  if (!forgotten && (await findAwaited(services, userId, componentId))) {
    throw new Problem('alreadyDone');
  }
  return forgotten ?? null;
}

/** Tells whether it has used up what a Worker can ask for in one run. */
export async function runAwaitedVersions(services: Services): Promise<boolean> {
  const { database, now } = services;
  const [due] = await database
    .select({ awaited: awaitedVersions })
    .from(awaitedVersions)
    .innerJoin(users, eq(users.id, awaitedVersions.userId))
    .where(and(lte(awaitedVersions.attemptAt, now()), eq(users.status, 'active')))
    .orderBy(asc(awaitedVersions.attemptAt))
    .limit(1);
  const claimed = due && (await change(services, due.awaited, { attemptAt: leaseEnd(now()) }));
  if (!claimed) return false;
  try {
    return await advance(services, claimed);
  } catch (error) {
    console.error('Awaited version could not advance', error);
    return wait(services, claimed, 'unavailable');
  }
}

async function advance(services: Services, awaited: Awaited) {
  const { userId, componentId, versionId: id, deployPre, device, place } = awaited;
  const { status } = await getVersion(services, userId, id);
  if (status !== 'ready') return settle(services, awaited);

  const { component } = await getComponent(services, userId, componentId);
  await advanceRehearsal(services, userId, id);
  const version = await getVersion(services, userId, id);
  const token = await versionToken(services, component);
  const head = await branchHead(token, component.repository, version.source);
  if (head !== headOf(version)) return fail(services, awaited, 'moved');
  const ci = ciOf(version);
  if (ci === 'failed') return fail(services, awaited, 'ciFailed');
  if (ci !== 'passed' && ci !== 'none') return wait(services, awaited, 'ciRunning');

  const held = await change(services, awaited, { status: 'creating' });
  if (!held) return true;
  try {
    await createVersion(services, { userId, id, deployPre, device: { device, place } });
  } catch (error) {
    if (!(error instanceof Problem && error.code === 'deploymentInProgress')) throw error;
    return wait(services, held, 'deploymentInProgress');
  }
  return settle(services, held);
}

async function settle(services: Services, awaited: Awaited) {
  const { status, refusal } = await getVersion(services, awaited.userId, awaited.versionId);
  if (status !== 'created') return fail(services, awaited, refusal?.reason ?? 'versionUnavailable');
  await change(services, awaited, { status: 'created', attemptAt: null });
  return true;
}

async function wait(services: Services, awaited: Awaited, reason: RunReason) {
  const now = services.now();
  if (isOverdue(awaited, now)) return fail(services, awaited, reason);
  await change(services, awaited, { status: 'waiting', attemptAt: nextAttempt(now) });
  return reason !== 'ciRunning';
}

async function fail(services: Services, awaited: Awaited, reason: RunReason) {
  const failed = await change(services, awaited, { status: 'failed', reason, attemptAt: null });
  if (failed) {
    await describeNotCreated(services, failed, reason)
      .then((alert) => sendAlert(services, alert))
      .catch(console.error);
  }
  return true;
}

const ofComponent = (userId: string, componentId: string) =>
  and(eq(awaitedVersions.userId, userId), eq(awaitedVersions.componentId, componentId));

/** Unless somebody has called it off in the meantime. */
async function change(
  { database }: Services,
  { userId, componentId, versionId, status, attemptAt }: Awaited,
  changes: Partial<typeof awaitedVersions.$inferInsert>,
) {
  if (!attemptAt) return undefined;
  const [changed] = await database
    .update(awaitedVersions)
    .set(changes)
    .where(
      and(
        ofComponent(userId, componentId),
        eq(awaitedVersions.versionId, versionId),
        eq(awaitedVersions.status, status),
        eq(awaitedVersions.attemptAt, attemptAt),
      ),
    )
    .returning();
  return changed;
}
