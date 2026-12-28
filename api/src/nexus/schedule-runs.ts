import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, ne, or } from 'drizzle-orm';
import { sendAlert } from '../alerts/outbox';
import { nexusRuns, nexusSchedules, users } from '../db/schema';
import { nextRun } from '../domain/calendar';
import { isNewer, isReversible } from '../domain/nexus-versions';
import type { RunReason } from '../domain/rules';
import { Problem } from '../http/problem';
import type { AlertContent } from '../mail/messages';
import { GRACE_MINUTES } from '../schedules/schedules';
import type { Services } from '../services';
import { isOfficial, requireAccess } from './access';
import { chooseVersion, hasChanges, prepareVersion, releaseVersion } from './creation';
import { listReleases } from './releases';
import { getNexusRules, plannedFor } from './rules';
import { launchDeployment, listDeployments, type Phase, readDeployment } from './runs';
import { momentsOf, type NexusRun, type NexusSchedule } from './schedules';

const MINUTE = 60_000;
const LEASE_MINUTES = 5;
/** It leaves every other minute for the schedules of the projects. */
const WAIT_MINUTES = 2;

type Changes = Partial<typeof nexusRuns.$inferInsert>;
type Step = { services: Services; schedule: NexusSchedule | null; run: NexusRun };

export async function runNexusSchedules(services: Services): Promise<boolean> {
  const { database, now } = services;
  const [due] = await database
    .select({ run: nexusRuns, schedule: nexusSchedules })
    .from(nexusRuns)
    .leftJoin(nexusSchedules, eq(nexusSchedules.id, nexusRuns.scheduleId))
    .where(
      and(
        lte(nexusRuns.attemptAt, now()),
        or(
          eq(nexusRuns.status, 'deploying'),
          isNull(nexusSchedules.status),
          ne(nexusSchedules.status, 'paused'),
        ),
      ),
    )
    .orderBy(asc(nexusRuns.attemptAt))
    .limit(1);
  if (due) {
    await advance(services, due.schedule, due.run);
    return true;
  }
  const [schedule] = await database
    .select()
    .from(nexusSchedules)
    .where(and(eq(nexusSchedules.status, 'active'), lte(nexusSchedules.nextRunAt, now())))
    .orderBy(asc(nexusSchedules.nextRunAt))
    .limit(1);
  if (!schedule) return false;
  const run = await open(services, schedule);
  if (run?.attemptAt && run.attemptAt <= now()) await advance(services, schedule, run);
  return true;
}

export async function automaticVersions({ database }: Services) {
  const found = await database
    .select({ version: nexusRuns.version })
    .from(nexusRuns)
    .where(isNotNull(nexusRuns.createdVersionAt));
  return new Set(found.map(({ version }) => version));
}

/** Starts what a schedule had for now, and leaves it ready for the next time. */
async function open(services: Services, schedule: NexusSchedule) {
  const { database, now } = services;
  const { id: scheduleId, action, nextRunAt, repeat } = schedule;
  const { createAt: _, ...planned } = momentsOf(schedule, nextRunAt, await getNexusRules(services));
  const isMoved = action === 'deploy' && planned.movedBy !== null;
  await database
    .update(nexusRuns)
    .set({ status: 'skipped', attemptAt: null })
    .where(and(eq(nexusRuns.scheduleId, scheduleId), eq(nexusRuns.status, 'approval')));
  const [opened] = await database
    .insert(nexusRuns)
    .values({
      id: crypto.randomUUID(),
      scheduleId,
      action,
      status: action === 'deploy' ? 'waiting' : 'creating',
      plannedAt: nextRunAt,
      ...(action === 'both' || isMoved ? planned : {}),
      startedAt: isMoved ? planned.deployAt : nextRunAt,
      attemptAt: isMoved ? planned.deployAt : now(),
    })
    .onConflictDoNothing()
    .returning();
  if (opened && action === 'deploy') await replaceOlder(services, opened);
  const next = repeat === 'once' ? null : nextRun(schedule, now());
  await database
    .update(nexusSchedules)
    .set(next ? { nextRunAt: next } : { status: 'done' })
    .where(
      and(
        eq(nexusSchedules.id, scheduleId),
        eq(nexusSchedules.nextRunAt, nextRunAt),
        eq(nexusSchedules.status, 'active'),
      ),
    );
  return opened;
}

/** Of what waits to be deployed, only the last one matters. */
const replaceOlder = ({ database }: Services, { id, scheduleId, plannedAt }: NexusRun) =>
  database
    .update(nexusRuns)
    .set({ status: 'replaced', attemptAt: null })
    .where(
      and(
        eq(nexusRuns.scheduleId, scheduleId ?? ''),
        eq(nexusRuns.status, 'waiting'),
        ne(nexusRuns.id, id),
        lt(nexusRuns.plannedAt, plannedAt),
      ),
    );

async function advance(services: Services, schedule: NexusSchedule | null, run: NexusRun) {
  if (!run.attemptAt) return;
  const [claimed] = await services.database
    .update(nexusRuns)
    .set({ attemptAt: new Date(services.now().getTime() + LEASE_MINUTES * MINUTE) })
    .where(and(eq(nexusRuns.id, run.id), eq(nexusRuns.attemptAt, run.attemptAt)))
    .returning();
  if (!claimed) return;
  const step = { services, schedule, run: claimed };
  try {
    if (claimed.status === 'creating') await create(step);
    else if (claimed.status === 'waiting') await deploy(step);
    else if (claimed.status === 'deploying') await follow(step);
    else await save(step, { attemptAt: null });
  } catch (error) {
    console.error('Scheduled Nexus could not advance', error);
    if (claimed.status === 'deploying') await later(step);
    else if (error instanceof Problem && error.code === 'notSupported') {
      await fail(step, 'notSupported');
    } else await wait(step, 'unavailable');
  }
}

async function create(step: Step) {
  const { services, schedule, run } = step;
  if (isLate(step)) return fail(step, awaited(run));
  const draft = await prepareVersion(services);
  const { last: previousVersion } = draft;
  if (run.version && run.version === previousVersion) return created(step);
  if (!hasChanges(draft)) {
    if (await isPending(step, previousVersion)) return deployExisting(step, previousVersion);
    return finish(step, { status: 'unchanged', previousVersion });
  }
  const { version, free, big } = chooseVersion(draft, schedule?.level ?? 'recommended');
  const numbered = { ...step, run: { ...run, version: version ?? null, previousVersion } };
  if (big || !version) {
    return review(numbered);
  }
  if (!free) return fail(numbered, 'taken');
  if (draft.ci === 'failed') return fail(numbered, 'ciFailed');
  if (draft.ci !== 'passed') return wait(numbered, 'ciRunning');
  if (!(await hold(step, { version, previousVersion }))) return;
  try {
    await releaseVersion(services, { version, commit: draft.commit }, draft);
  } catch (error) {
    if (!(error instanceof Problem && error.code === 'repositoryChanged')) throw error;
    return later(step);
  }
  return created(step);
}

/** Whether somebody left it ready and nobody has deployed it, nor decided not to. */
async function isPending({ services, run }: Step, version: string | null): Promise<boolean> {
  if (!run.deployAt || !version || !isNewer(version, services.release.version)) return false;
  const [known] = await services.database
    .select({ id: nexusRuns.id })
    .from(nexusRuns)
    .where(
      and(
        eq(nexusRuns.version, version),
        inArray(nexusRuns.status, ['waiting', 'approval', 'deploying', 'skipped', 'review']),
      ),
    )
    .limit(1);
  if (known) return false;
  const access = await requireAccess(services, { actions: 'write', contents: 'read' });
  return (await listDeployments(access)).every((one) => one.version !== version);
}

/** There is nothing to create, so all that is left of the run is its deployment. */
function deployExisting(step: Step, version: string | null) {
  const { services, run } = step;
  const from = new Date(Math.max(run.deployAt?.getTime() ?? 0, services.now().getTime()));
  return save(step, {
    action: 'deploy',
    status: 'waiting',
    version,
    previousVersion: services.release.version,
    reason: null,
    startedAt: from,
    attemptAt: from,
  });
}

async function created(step: Step) {
  const { services, run } = step;
  await replaceOlder(services, run);
  const createdVersionAt = services.now();
  if (!run.deployAt) {
    return finish(step, { status: 'created', createdVersionAt, reason: null });
  }
  const from = new Date(Math.max(run.deployAt.getTime(), createdVersionAt.getTime()));
  return save(step, {
    status: 'waiting',
    createdVersionAt,
    reason: null,
    startedAt: from,
    attemptAt: from,
  });
}

async function deploy(step: Step) {
  const { services, schedule, run } = step;
  if (isLate(step)) return fail(step, awaited(run));
  const access = await requireAccess(services, { actions: 'write', contents: 'read' });
  const deployments = await listDeployments(access);
  const installed = services.release.version;
  const launched = deployments.find(
    ({ version, startedAt }) => version === run.version && isSince(startedAt, run.startedAt),
  );
  if (run.version && launched) return deploying(step, launched.id);

  if (!run.approved) {
    const { deployAt, movedBy } = plannedFor(services.now(), await getNexusRules(services));
    if (movedBy) {
      const movedFrom = run.movedFrom ?? run.deployAt ?? run.startedAt;
      const later = { deployAt, startedAt: deployAt, attemptAt: deployAt };
      return save(step, { ...later, movedFrom, movedBy, reason: null });
    }
  }

  let { version } = run;
  if (!version) {
    const { releases } = await listReleases(access.token);
    version =
      releases.find(({ definitive }) => definitive || isOfficial(services))?.version ?? null;
    const isTried = deployments.some((one) => one.version === version && one.outcome !== 'running');
    if (!version || !isNewer(version, installed) || isTried) {
      return finish(step, { status: 'unchanged', previousVersion: installed });
    }
  }
  const chosen = { ...step, run: { ...run, version, previousVersion: installed } };
  if (!isNewer(version, installed)) {
    return finish(chosen, { status: 'unchanged', version, previousVersion: installed });
  }
  if (!isReversible(installed, version)) return review(chosen);
  if (schedule?.requireIdle !== false && deployments.some(({ outcome }) => outcome === 'running')) {
    return wait(chosen, 'deploymentInProgress');
  }
  if (schedule?.requireApproval && !run.approved) {
    const saved = await finish(chosen, { ...named(chosen), status: 'approval', reason: null });
    if (saved) await alert(chosen, 'approval', { kind: 'approval', activeVersion: installed });
    return saved;
  }
  if (!(await hold(chosen, named(chosen)))) return;
  return deploying(chosen, await launchDeployment(access, version));
}

const deploying = (step: Step, deploymentId: string) =>
  later(step, { ...named(step), status: 'deploying', deploymentId, reason: null });

const phaseNames: Record<Phase['name'], string> = {
  check: 'Comprobar',
  prepare: 'Preparar',
  database: 'Base de datos',
  publish: 'Publicar',
  verify: 'Comprobar que responde',
};

/** The version just deployed is the one that finds out how it went. */
async function follow(step: Step) {
  const { services, run } = step;
  const access = await requireAccess(services, { actions: 'read' });
  const { status, phases, returned, reason, finishedAt } = await readDeployment(
    access,
    run.deploymentId ?? '',
  );
  if (status === 'running') return later(step);
  const deployedAt = finishedAt ? new Date(finishedAt) : services.now();
  if (status === 'succeeded') {
    const saved = await finish(step, { status: 'deployed', deployedAt });
    if (saved) {
      await alert(step, 'deployed', {
        kind: 'success',
        automatic: true,
        previousVersion: run.previousVersion,
        at: deployedAt.toISOString(),
      });
    }
    return saved;
  }
  const saved = await finish(step, { status: 'failed', deployedAt, returned, reason });
  const failed = phases.find((phase) => phase.status === 'failed');
  if (saved) {
    await alert(step, 'failed', {
      kind: 'failure',
      stage: failed ? phaseNames[failed.name] : 'Desplegar',
      activeVersion: services.release.version,
      log: [],
      at: deployedAt.toISOString(),
    });
  }
  return saved;
}

async function review(step: Step) {
  const { services, run } = step;
  const irreversible = run.status === 'waiting';
  const saved = await finish(step, {
    ...named(step),
    status: 'review',
    reason: irreversible ? 'irreversible' : null,
  });
  if (saved) {
    await alert(step, 'review', {
      kind: 'review',
      irreversible,
      activeVersion: services.release.version,
      ...(!irreversible && { path: '/nexus/new' }),
    });
  }
  return saved;
}

async function fail(step: Step, reason: RunReason) {
  const { services, run } = step;
  const saved = await finish(step, { ...named(step), status: 'failed', reason });
  if (!saved) return;
  const activeVersion = services.release.version;
  await alert(
    step,
    reason,
    run.status === 'creating'
      ? { kind: 'notCreated', reason, branches: [], activeVersion }
      : { kind: 'notDeployed', reasons: [reason], activeVersion },
  );
}

type NexusAlert = AlertContent extends infer Content
  ? Content extends { kind: 'connection' }
    ? never
    : Omit<Content, 'component' | 'environment' | 'version' | 'at' | 'path'> & {
        at?: string;
        path?: `/${string}`;
      }
  : never;

/** Nexus has no owner, so it tells whoever runs it. */
async function alert({ services, run }: Step, name: string, content: NexusAlert) {
  const admins = await services.database
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'superadmin'), eq(users.status, 'active')));
  for (const { id: userId } of admins) {
    await sendAlert(services, {
      userId,
      key: `nexus:${run.id}:${run.startedAt.getTime()}:${name}`,
      content: {
        component: 'Nexus',
        environment: 'pro',
        version: run.version ?? '',
        at: (run.status === 'creating' ? run.plannedAt : run.startedAt).toISOString(),
        path: run.scheduleId ? `/nexus/schedules/${run.scheduleId}` : '/nexus',
        ...content,
      },
    }).catch(console.error);
  }
}

/** What it was waiting for says more than having waited too long. */
const awaited = ({ reason }: NexusRun): RunReason =>
  reason && reason !== 'irreversible' && reason !== 'token' ? reason : 'missed';

const named = ({ run: { version, previousVersion } }: Step) => ({ version, previousVersion });

const isLate = ({ services, run }: Step) =>
  services.now().getTime() > run.startedAt.getTime() + GRACE_MINUTES * MINUTE;

/** GitHub tells the time without the milliseconds. */
const isSince = (moment: string, start: Date) =>
  Date.parse(moment) >= Math.floor(start.getTime() / 1000) * 1000;

const wait = (step: Step, reason: RunReason) =>
  isLate(step) ? fail(step, reason) : later(step, { reason });

const later = (step: Step, changes: Changes = {}) =>
  save(step, {
    attemptAt: new Date(step.services.now().getTime() + WAIT_MINUTES * MINUTE),
    ...changes,
  });

const finish = (step: Step, changes: Changes) => save(step, { attemptAt: null, ...changes });

/** The last look before GitHub, where there is no way to take it back. */
async function hold({ services, run }: Step, changes: Changes) {
  if (!run.attemptAt) return false;
  const [held] = await services.database
    .update(nexusRuns)
    .set(changes)
    .where(
      and(
        eq(nexusRuns.id, run.id),
        eq(nexusRuns.status, run.status),
        eq(nexusRuns.attemptAt, run.attemptAt),
      ),
    )
    .returning({ id: nexusRuns.id });
  return Boolean(held);
}

/** Unless someone has decided something else about it in the meantime. */
async function save({ services, run }: Step, changes: Changes) {
  const [saved] = await services.database
    .update(nexusRuns)
    .set(changes)
    .where(
      and(
        eq(nexusRuns.id, run.id),
        eq(nexusRuns.status, run.status),
        isNotNull(nexusRuns.attemptAt),
      ),
    )
    .returning({ id: nexusRuns.id });
  return Boolean(saved);
}

type Decision = (services: Services, schedule: NexusSchedule, id: string) => Promise<void>;

export const deployNexusNow: Decision = async (services, schedule, id) => {
  const run = await getNexusRun(services, schedule, id);
  if (run.status !== 'waiting' && run.status !== 'approval') throw new Problem('alreadyDone');
  const now = services.now();
  await decide(services, schedule, run, {
    status: 'waiting',
    approved: true,
    ...(run.deployAt && { deployAt: now, movedFrom: null, movedBy: null }),
    startedAt: now,
    attemptAt: now,
  });
};

export const skipNexusRun: Decision = async (services, schedule, id) => {
  const run = await getNexusRun(services, schedule, id);
  if (run.status !== 'waiting' && run.status !== 'approval') throw new Problem('alreadyDone');
  await change(services, run, { status: 'skipped', attemptAt: null });
};

export const repeatNexusRun: Decision = async (services, schedule, id) => {
  const run = await getNexusRun(services, schedule, id);
  if (run.status !== 'failed') throw new Problem('alreadyDone');
  const now = services.now();
  const deploys = [schedule.action, run.action].includes('deploy') || run.createdVersionAt;
  await decide(services, schedule, run, {
    status: deploys ? 'waiting' : 'creating',
    approved: Boolean(deploys),
    reason: null,
    returned: false,
    deploymentId: null,
    deployedAt: null,
    startedAt: now,
    attemptAt: now,
  });
};

async function decide(
  services: Services,
  schedule: NexusSchedule,
  run: NexusRun,
  changes: Changes,
) {
  await advance(services, schedule, await change(services, run, changes));
}

async function change({ database }: Services, run: NexusRun, changes: Changes) {
  const [changed] = await database
    .update(nexusRuns)
    .set(changes)
    .where(and(eq(nexusRuns.id, run.id), eq(nexusRuns.status, run.status)))
    .returning();
  if (!changed) throw new Problem('alreadyDone');
  return changed;
}

export async function getNexusRun(
  { database }: Services,
  { id: scheduleId }: NexusSchedule,
  id: string,
) {
  const [run] = await database
    .select()
    .from(nexusRuns)
    .where(and(eq(nexusRuns.id, id), eq(nexusRuns.scheduleId, scheduleId)));
  if (!run) throw new Problem('notFound');
  return run;
}
