import { and, eq, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { recordActivity } from '../audit/activity';
import { nexusAwaited } from '../db/schema';
import { isOverdue, leaseEnd, nextAttempt } from '../domain/awaited';
import type { RunReason } from '../domain/rules';
import { Problem } from '../http/problem';
import { branchHead } from '../providers/github';
import type { Services } from '../services';
import { BRANCH, OFFICIAL_REPOSITORY, requireAccess } from './access';
import { type NexusAlert, tellAboutNexus } from './alerts';
import { checkCi } from './ci';
import { prepareVersion, releaseVersion, versionRequest } from './creation';
import { launchVersion } from './deployments';
import { type Requester, recordCreation, recordLaunch } from './records';
import { listReleases } from './releases';
import { listDeployments } from './runs';

type Awaited = typeof nexusAwaited.$inferSelect;

const ONLY = 1;

export const awaitedRequest = versionRequest.extend({ deploy: z.boolean() });

/** Leaves a version ready to be created, and deployed if asked, as soon as its CI passes. */
export async function awaitNexusVersion(
  services: Services,
  { version, commit, deploy }: z.infer<typeof awaitedRequest>,
  { userId, username, device, place }: Requester,
) {
  const draft = await prepareVersion(services);
  if (draft.commit !== commit) throw new Problem('repositoryChanged');
  const chosen = draft.versions.find((next) => next.version === version);
  if (!chosen?.free || !chosen.compatible || draft.ci === 'failed') {
    throw new Problem('checksFailed');
  }
  const { database, now } = services;
  const values = {
    version,
    commit,
    deploy,
    status: 'waiting' as const,
    reason: null,
    deploymentId: null,
    userId,
    username,
    device: device ?? '',
    place,
    createdAt: now(),
    attemptAt: now(),
  };
  await database
    .insert(nexusAwaited)
    .values({ id: ONLY, ...values })
    .onConflictDoUpdate({ target: nexusAwaited.id, set: values });
  await recordActivity(
    services,
    { userId, device, place },
    { action: 'nexus', summary: `Nexus ${version} programada al pasar la CI` },
  );
}

export async function describeAwaitedNexus({ database }: Services) {
  const [found] = await database.select().from(nexusAwaited);
  if (!found) return null;
  const { version, commit, deploy, status, reason, deploymentId, createdAt } = found;
  return { version, commit, deploy, status, reason, deploymentId, createdAt };
}

/** Calls it off, or forgets how the last one ended. */
export async function forgetAwaitedNexus({ database }: Services) {
  const [forgotten] = await database
    .delete(nexusAwaited)
    .where(inArray(nexusAwaited.status, ['waiting', 'created', 'failed']))
    .returning();
  if (forgotten) return forgotten;
  const [left] = await database.select({ id: nexusAwaited.id }).from(nexusAwaited);
  if (left) throw new Problem('alreadyDone');
  return null;
}

/** Tells whether it has used up what a Worker can ask for in one run. */
export async function runAwaitedNexus(services: Services): Promise<boolean> {
  const { database, now } = services;
  const [due] = await database
    .select()
    .from(nexusAwaited)
    .where(lte(nexusAwaited.attemptAt, now()));
  const claimed = due && (await change(services, due, { attemptAt: leaseEnd(now()) }));
  if (!claimed) return false;
  try {
    return await advance(services, claimed);
  } catch (error) {
    console.error('Awaited Nexus could not advance', error);
    await wait(services, claimed, 'unavailable');
    return true;
  }
}

async function advance(services: Services, awaited: Awaited) {
  const { version, commit, deploy } = awaited;
  const access = await requireAccess(services, { actions: 'write', contents: 'write' });
  const { token } = access;
  const [head, ci] = await Promise.all([
    branchHead(token, OFFICIAL_REPOSITORY, BRANCH),
    checkCi(token, commit),
  ]);
  if (awaited.status === 'creating' && (await isCreated(token, version))) {
    await finish(services, awaited);
    return true;
  }
  if (head !== commit) return fail(services, awaited, 'moved');
  if (ci === 'failed') return fail(services, awaited, 'ciFailed');
  if (ci !== 'passed') return wait(services, awaited, 'ciRunning');
  if (deploy && (await listDeployments(access)).some(({ outcome }) => outcome === 'running')) {
    return wait(services, awaited, 'deploymentInProgress');
  }
  const draft = await prepareVersion(services);
  if (!draft.versions.some((next) => next.version === version && next.free)) {
    return fail(services, awaited, 'taken');
  }
  const held = await change(services, awaited, {
    status: 'creating',
    attemptAt: leaseEnd(services.now()),
  });
  if (!held) return true;
  try {
    await releaseVersion(services, { version, commit }, draft);
  } catch (error) {
    if (!(error instanceof Problem && error.code === 'repositoryChanged')) throw error;
    return fail(services, held, 'moved');
  }
  await finish(services, held);
  return true;
}

/** Nexus may have stopped after creating it and before writing it down. */
const isCreated = async (token: string, version: string) =>
  (await listReleases(token)).releases.some((release) => release.version === version);

async function finish(services: Services, awaited: Awaited) {
  const { version, deploy } = awaited;
  await recordCreation(services, awaited, version).catch(console.error);
  if (!deploy) {
    await change(services, awaited, { status: 'created', attemptAt: null });
    return;
  }
  try {
    const deploymentId = await launchVersion(services, version);
    await change(services, awaited, { status: 'created', attemptAt: null, deploymentId });
    await recordLaunch(services, awaited, version, deploymentId).catch(console.error);
  } catch (error) {
    console.error('Awaited Nexus was not deployed', error);
    const reason: RunReason =
      error instanceof Problem && error.code === 'deploymentInProgress'
        ? 'deploymentInProgress'
        : 'unavailable';
    await change(services, awaited, { status: 'created', attemptAt: null, reason });
    await tell(services, awaited, { kind: 'notDeployed', reasons: [reason] }, '/nexus');
  }
}

async function wait(services: Services, awaited: Awaited, reason: RunReason) {
  const now = services.now();
  if (isOverdue(awaited, now)) return fail(services, awaited, reason);
  await change(services, awaited, { attemptAt: nextAttempt(now) });
  return false;
}

async function fail(services: Services, awaited: Awaited, reason: RunReason) {
  const failed = await change(services, awaited, { status: 'failed', reason, attemptAt: null });
  if (failed) {
    await tell(services, awaited, { kind: 'notCreated', reason, branches: [] }, '/nexus/new');
  }
  return true;
}

type Unfinished = NexusAlert extends infer Content
  ? Content extends { kind: 'notCreated' | 'notDeployed' }
    ? Omit<Content, 'activeVersion'>
    : never
  : never;

const tell = (services: Services, awaited: Awaited, content: Unfinished, path: `/${string}`) =>
  tellAboutNexus(services, `awaited:${awaited.createdAt.getTime()}:${content.kind}`, {
    version: awaited.version,
    at: services.now().toISOString(),
    path,
    activeVersion: services.release.version,
    ...content,
  }).catch(console.error);

/** Unless somebody has called it off in the meantime. */
async function change(
  { database }: Services,
  { createdAt, status, attemptAt }: Awaited,
  changes: Partial<typeof nexusAwaited.$inferInsert>,
) {
  if (!attemptAt) return undefined;
  const [changed] = await database
    .update(nexusAwaited)
    .set(changes)
    .where(
      and(
        eq(nexusAwaited.createdAt, createdAt),
        eq(nexusAwaited.status, status),
        eq(nexusAwaited.attemptAt, attemptAt),
      ),
    )
    .returning();
  return changed;
}
