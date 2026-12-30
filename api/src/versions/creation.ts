import { and, desc, eq } from 'drizzle-orm';
import { labelOf } from '../alerts/describe';
import { recordActivity } from '../audit/activity';
import { recordDeployment } from '../audit/deployments';
import type { Device } from '../auth/sessions';
import { operations, versions } from '../db/schema';
import { type Refusal, tipOf } from '../domain/version-plan';
import { Problem } from '../http/problem';
import { getComponent } from '../operations/components';
import type { Component, Environment, Task } from '../operations/drivers/driver';
import { describeOperation } from '../operations/journey';
import { type RefUpdate, updateRefs } from '../providers/github-versions';
import type { Services } from '../services';
import {
  advanceRehearsal,
  alignmentMessage,
  getVersion,
  type Version,
  versionToken,
} from './rehearsal';
import { createCommit, readVersionState } from './repository';
import { deploysWithTag, getVersioned } from './settings';

type Request = {
  userId: string;
  id: string;
  deployPre: boolean;
  /** Without a device, Nexus creates it by itself because it was scheduled. */
  device?: Device;
  idempotencyKey?: string;
};

/** Moves the branches and creates the tag. The workflow that the tag starts is followed as any other. */
export async function createVersion(
  services: Services,
  { userId, id, deployPre, device, idempotencyKey }: Request,
) {
  const version = await getVersion(services, userId, id);
  const { component, environments } = await getVersioned(services, userId, version.componentId);
  const environment = environments.find(({ name }) => name === 'pro');
  const deploys = deploysWithTag(version);
  if (deploys && !environment) throw new Problem('notFound');
  if (version.status !== 'ready') throw new Problem('alreadyDone');
  if (version.checks.some(({ blocking, status }) => blocking && status !== 'passed')) {
    throw new Problem('checksFailed');
  }

  const operation =
    deploys && environment
      ? await openOperation(services, version, environment, idempotencyKey)
      : null;
  const forget = async () => {
    if (!operation) return;
    await services.database
      .delete(operations)
      .where(and(eq(operations.userId, userId), eq(operations.id, operation.id)));
  };
  const startedAt = services.now();
  const pre = deployPre ? environments.find(({ name }) => name === 'pre') : undefined;
  let refusal: Refusal | null;
  let aligned: string | null;
  try {
    ({ refusal, aligned } = await publish(services, component, version, pre?.branch ?? null));
  } catch (error) {
    await forget();
    throw error;
  }
  await services.database
    .update(versions)
    .set({
      status: refusal ? 'refused' : 'created',
      refusal,
      startedAt,
      finishedAt: services.now(),
    })
    .where(and(eq(versions.userId, userId), eq(versions.id, id)));
  if (!refusal && pre?.workflow && aligned) {
    await followAligned({ services, component, environment: pre }, version, aligned, device).catch(
      console.error,
    );
  }
  if (!refusal && operation && environment) {
    await recordDeployment({ services, component, environment, operation }, device).catch(
      console.error,
    );
    return;
  }
  await forget();
  await recordActivity(
    services,
    { userId, device: null, place: null, ...device },
    {
      action: 'deployment',
      summary: `Crear ${await labelOf(services, component)} ${version.tag}`,
      ...(refusal && { failed: true }),
    },
  );
}

async function openOperation(
  services: Services,
  version: Version,
  environment: Environment,
  idempotencyKey?: string,
) {
  const { userId, componentId, tag } = version;
  const [operation] = await services.database
    .insert(operations)
    .values({
      userId,
      id: crypto.randomUUID(),
      componentId,
      environment: 'pro',
      kind: 'deploy',
      method: 'tag',
      trigger: version.trigger,
      idempotencyKey: idempotencyKey ?? null,
      targetId: version.id,
      commit: tipOf(version, version.target),
      version: tag,
      title: `Versión ${tag}`,
      replacedCommit: environment.deployedCommit,
      replacedVersion: environment.deployedVersion,
      stages: [],
      status: 'running',
      createdAt: services.now(),
    })
    .onConflictDoNothing()
    .returning();
  if (!operation) throw new Problem('deploymentInProgress');
  return operation;
}

/** GitHub deploys PRE by itself when its branch moves, so there is only a run to look for. */
async function followAligned(
  place: Omit<Task, 'operation'>,
  version: Version,
  commit: string,
  device: Device | undefined,
) {
  const { services, environment } = place;
  const { userId, componentId, tag } = version;
  const [operation] = await services.database
    .insert(operations)
    .values({
      userId,
      id: crypto.randomUUID(),
      componentId,
      environment: 'pre',
      kind: 'deploy',
      method: 'tag',
      trigger: version.trigger,
      targetId: version.id,
      commit,
      title: `Versión ${tag}`,
      replacedCommit: environment.deployedCommit,
      replacedVersion: environment.deployedVersion,
      stages: [],
      status: 'running',
      createdAt: services.now(),
    })
    .onConflictDoNothing()
    .returning();
  if (operation) await recordDeployment({ ...place, operation }, device);
}

async function publish(
  services: Services,
  component: Component,
  version: Version,
  preBranch: string | null,
): Promise<{ refusal: Refusal | null; aligned: string | null }> {
  const { repository } = component;
  const { heads, source, target, tag, merges } = version;
  const token = await versionToken(services, component);
  const branches = Object.keys(heads);
  const readState = () =>
    readVersionState(token, repository, { source, branches, manifest: 'package.json' });
  const reasonIn = (state: Awaited<ReturnType<typeof readState>>): Refusal | null => {
    const moved = branches.find((branch) => state.heads[branch] !== heads[branch]);
    if (moved) return { reason: 'moved', branch: moved };
    return state.tags.includes(tag) ? { reason: 'taken' } : null;
  };
  const early = reasonIn(await readState());
  if (early) return { refusal: early, aligned: null };

  const tips = new Map(branches.map((branch) => [branch, tipOf(version, branch)]));
  let aligned: string | null = null;
  const staging = merges.find(({ into, status }) => into === preBranch && status === 'merged');
  if (staging?.tree && staging.into !== target) {
    aligned = await createCommit(token, repository, {
      message: alignmentMessage(version, staging, true),
      tree: staging.tree,
      parents: [heads[staging.into] ?? '', tips.get(staging.from) ?? ''],
    });
    tips.set(staging.into, aligned);
  }
  const updates = [...tips].flatMap(([branch, after]): RefUpdate[] => {
    const before = heads[branch] ?? null;
    return after === before ? [] : [{ name: `refs/heads/${branch}`, before, after }];
  });
  // Moving every reference at once only takes commits, so the tag cannot be an annotated one.
  updates.push({ name: `refs/tags/${tag}`, before: null, after: tipOf(version, target) });
  const accepted = await updateRefs(token, repository, updates).catch((error) => {
    if (error instanceof Problem) return false;
    throw error;
  });
  if (accepted) return { refusal: null, aligned };

  // Without an answer the change may have gone through, so what counts is what GitHub has now.
  const state = await readState();
  const applied = [...tips].every(([branch, tip]) => state.heads[branch] === tip);
  if (applied && state.tags.includes(tag)) return { refusal: null, aligned };
  return { refusal: reasonIn(state) ?? { reason: 'protected' }, aligned: null };
}

export async function describeVersion(services: Services, userId: string, id: string) {
  const version = await getVersion(services, userId, id);
  const [{ component, environments }, [operation]] = await Promise.all([
    getComponent(services, userId, version.componentId),
    services.database
      .select({ id: operations.id })
      .from(operations)
      .where(
        and(
          eq(operations.userId, userId),
          eq(operations.componentId, version.componentId),
          eq(operations.environment, 'pro'),
          eq(operations.method, 'tag'),
          eq(operations.targetId, id),
        ),
      )
      .orderBy(desc(operations.createdAt))
      .limit(1),
  ]);
  const preBranch = environments.find(({ name }) => name === 'pre')?.branch;
  const { merges, heads, source, target } = version;
  return {
    id,
    tag: version.tag,
    target,
    previousTag: version.previousTag,
    status: version.status,
    refusal: version.refusal,
    checks: version.checks,
    notes: version.notes,
    changelog: version.changelog,
    merges: merges.map(({ commit: _, tree: __, ...merge }) => merge),
    checkedCommit: heads[source],
    commit: tipOf(version, target),
    canDeployPre: merges.some(
      ({ into, status }) => into === preBranch && into !== target && status === 'merged',
    ),
    createdAt: version.createdAt,
    rehearsedAt: version.rehearsedAt,
    startedAt: version.startedAt,
    finishedAt: version.finishedAt,
    component: {
      id: component.id,
      name: component.name,
      target: component.target,
      repository: component.repository,
    },
    operation: operation ? await describeOperation(services, userId, operation.id) : null,
  };
}

export async function advanceVersion(services: Services, userId: string, id: string) {
  await advanceRehearsal(services, userId, id);
  return describeVersion(services, userId, id);
}
