import { and, desc, eq, isNull, like, lt, or } from 'drizzle-orm';
import { activity, nexusRuns, nexusSchedules, nexusSteps, users } from '../db/schema';
import { type JourneyStep, journeyOf, journeyStep, type Launch } from '../domain/nexus-journey';
import { isNewer, isReversible } from '../domain/nexus-versions';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { isOfficial, requireAccess } from './access';
import { activityId } from './deployments';
import { listReleases, type Release } from './releases';
import { getNexusRules } from './rules';
import { type Deployments, listDeployments } from './runs';
import { describeRun, mainOf, momentsOf, type NexusRun, type NexusSchedule } from './schedules';
import { previousTo } from './status';

const RETENTION_DAYS = 365;
const OLDEST_DEPLOYMENTS = 100;
const createdText = (version: string) => `Nexus ${version} creada`;

type Facts = Awaited<ReturnType<typeof readFacts>>;

async function readFacts(services: Services) {
  const { database } = services;
  const access = await requireAccess(services, { actions: 'read', contents: 'read' });
  const [deployments, { releases }, runs, steps, records, schedules, rules] = await Promise.all([
    listDeployments(access, OLDEST_DEPLOYMENTS),
    listReleases(access.token),
    database.select().from(nexusRuns).orderBy(desc(nexusRuns.plannedAt), desc(nexusRuns.id)),
    database.select().from(nexusSteps).orderBy(desc(nexusSteps.createdAt)),
    database
      .select({
        summary: activity.summary,
        operationId: activity.operationId,
        username: users.username,
      })
      .from(activity)
      .leftJoin(users, eq(users.id, activity.userId))
      .where(
        and(
          eq(activity.action, 'nexus'),
          or(
            like(activity.operationId, activityId('%')),
            like(activity.summary, createdText('v%')),
          ),
        ),
      ),
    database.select().from(nexusSchedules),
    getNexusRules(services),
  ]);
  const official = isOfficial(services);
  const installed = services.release.version;
  const next = releases.find(({ definitive }) => official || definitive);
  return {
    installed,
    official,
    deployments: deployments.toReversed(),
    releases,
    runs,
    steps,
    records,
    schedules,
    rules,
    available: next && isNewer(next.version, installed) ? next.version : null,
    previous: previousTo(installed, deployments)?.version ?? null,
  };
}

/** Every version and how it got there, with the runs that did not end in one. */
export async function describeNexusHistory(services: Services) {
  const facts = await readFacts(services);
  const launches = facts.deployments.map((deployment) => launchOf(facts, deployment));
  const versions = facts.releases
    .filter((release) => isShown(facts, release))
    .map((release) => {
      const { steps: _, ...journey } = journeyOf(factsOf(facts, launches, release));
      return { id: release.version, version: release.version, action: null, ...journey };
    });
  const attached = new Set(facts.releases.map(({ version }) => version));
  const runs = facts.runs.flatMap((run) => describeLooseRun(run, attached) ?? []);
  return {
    official: facts.official,
    entries: [...versions, ...runs].sort((one, other) => dateOf(other) - dateOf(one)),
  };
}

export async function describeNexusVersion(services: Services, version: string) {
  const facts = await readFacts(services);
  const release = facts.releases.find((found) => found.version === version);
  if (!release || !isShown(facts, release)) throw new Problem('notFound');
  const launches = facts.deployments.map((deployment) => launchOf(facts, deployment));
  const journey = journeyOf(factsOf(facts, launches, release));
  const runId = journey.steps.findLast((step) => step.runId)?.runId;
  const run = facts.runs.find(({ id }) => id === runId);
  const scheduleId = run?.scheduleId ?? plannedSchedule(facts, version)?.schedule.id;
  const waiting = facts.runs.find((run) => isWaitingFor(facts, run, version));
  return {
    version,
    official: facts.official,
    ...journey,
    notes: release.notes,
    schedule: facts.schedules.find(({ id }) => id === scheduleId) ?? null,
    waiting: waiting?.scheduleId ? { id: waiting.id, scheduleId: waiting.scheduleId } : null,
    installable: version === facts.available,
    previous: version === facts.installed ? facts.previous : null,
  };
}

const dateOf = (entry: Record<'created' | 'deployed' | 'failure', JourneyStep | null>) =>
  Date.parse((entry.deployed ?? entry.failure ?? entry.created)?.at ?? '');

/** Other installations only know the versions that reached them, or that still can. */
const isShown = (facts: Facts, { version, definitive }: Release) =>
  facts.official ||
  version === facts.installed ||
  (definitive && isNewer(version, facts.installed)) ||
  facts.deployments.some((deployment) => deployment.version === version);

function launchOf(facts: Facts, { id, version, ...deployment }: Deployments[number]): Launch {
  const { runs, steps, records } = facts;
  const own = runs.find(({ deploymentId }) => deploymentId === id);
  /** Repeating a run makes it forget the deployment that failed. */
  const run =
    own ??
    runs.find(
      (run) =>
        version && run.version === version && Date.parse(deployment.startedAt) >= +run.plannedAt,
    );
  const step =
    steps.find(({ deploymentId }) => deploymentId === id) ??
    steps.find(({ kind, runId }) => own && kind !== 'skip' && runId === own.id);
  const record = records.find(({ operationId }) => operationId === activityId(id));
  const byHand = step ?? record;
  return {
    id,
    version,
    ...deployment,
    scheduled: !byHand && Boolean(run),
    author: byHand?.username ?? null,
    runId: own?.id ?? null,
    reason: own?.reason ?? null,
    returned: own?.returned ?? false,
  };
}

function factsOf(facts: Facts, launches: Launch[], { version, publishedAt }: Release) {
  return {
    version,
    installed: facts.installed,
    origin: originOf(facts, version, publishedAt),
    launches,
    attempts: attemptsOf(facts, version),
    planned: plannedFor(facts, version),
  };
}

function originOf({ official, runs, steps, records }: Facts, version: string, at: string) {
  if (!official) return journeyStep({ kind: 'published', at });
  const run = runs.find((run) => run.version === version && run.createdVersionAt);
  if (run?.createdVersionAt) {
    const at = run.createdVersionAt.toISOString();
    return journeyStep({ kind: 'created', at, scheduled: true, runId: run.id });
  }
  const author =
    steps.find((step) => step.kind === 'create' && step.version === version) ??
    records.find(({ summary }) => summary === createdText(version));
  return journeyStep({ kind: 'created', at, scheduled: false, author: author?.username ?? null });
}

function attemptsOf({ runs, steps }: Facts, version: string): JourneyStep[] {
  return runs.flatMap((run) => {
    const { id: runId, status, reason, deploymentId, startedAt } = run;
    if (run.version !== version || deploymentId || !isAbout(run)) return [];
    if (status === 'failed') {
      const at = startedAt.toISOString();
      return [journeyStep({ kind: 'failed', at, scheduled: true, runId, reason })];
    }
    if (status !== 'skipped') return [];
    const step = steps.find((step) => step.kind === 'skip' && step.runId === runId);
    return [
      journeyStep({
        kind: 'skipped',
        at: (step?.createdAt ?? startedAt).toISOString(),
        scheduled: !step,
        author: step?.username ?? null,
        runId,
      }),
    ];
  });
}

/** One that could not create its version only has the number that it wanted. */
const isAbout = ({ action, createdVersionAt }: NexusRun) =>
  action === 'deploy' || createdVersionAt !== null;

const isWaitingFor = ({ available, schedules }: Facts, run: NexusRun, version: string) =>
  (run.status === 'waiting' || run.status === 'approval') &&
  (run.version ?? available) === version &&
  schedules.some(({ id, status }) => id === run.scheduleId && status !== 'paused');

function plannedFor(facts: Facts, version: string): JourneyStep | null {
  const run = facts.runs.find((run) => isWaitingFor(facts, run, version));
  if (run) {
    const at = (run.deployAt ?? run.startedAt).toISOString();
    return journeyStep({ kind: 'planned', at, scheduled: true, runId: run.id });
  }
  const at = plannedSchedule(facts, version)?.deployAt.toISOString();
  return at ? journeyStep({ kind: 'planned', at, scheduled: true }) : null;
}

/** The first schedule that will take a version which nobody has tried to deploy. */
function plannedSchedule(facts: Facts, version: string) {
  const { available, installed, deployments, schedules, rules } = facts;
  if (version !== available || !isReversible(installed, version)) return undefined;
  if (deployments.some((deployment) => deployment.version === version)) return undefined;
  return schedules
    .filter(({ action, status }) => action === 'deploy' && status === 'active')
    .flatMap((schedule: NexusSchedule) => {
      const { deployAt } = momentsOf(schedule, schedule.nextRunAt, rules);
      return deployAt ? [{ schedule, deployAt }] : [];
    })
    .sort((one, other) => +one.deployAt - +other.deployAt)[0];
}

const looseStates = {
  creating: 'creating',
  review: 'review',
  failed: 'failed',
  skipped: 'skipped',
  replaced: 'unchanged',
  unchanged: 'unchanged',
} as const;

/** What a schedule did when there was no version to tell it about. */
function describeLooseRun(run: NexusRun, versions: Set<string>) {
  const { id, status, plannedAt, reason } = run;
  if (!(status in looseStates)) return undefined;
  const isTold = run.version !== null && versions.has(run.version) && isAbout(run);
  if (isTold && status !== 'unchanged') return undefined;
  const action = actionOf(run);
  const step = journeyStep({
    kind: 'ran',
    at: plannedAt.toISOString(),
    scheduled: true,
    runId: id,
    reason,
  });
  const deploys = action === 'deploy';
  return {
    id,
    version: null,
    action,
    state: looseStates[status as keyof typeof looseStates],
    created: deploys ? null : step,
    deployed: deploys ? step : null,
    failure: status === 'failed' ? step : null,
    planned: null,
  };
}

export async function describePastNexusRun(services: Services, id: string) {
  const { database } = services;
  const [found] = await database
    .select({ run: nexusRuns, schedule: nexusSchedules })
    .from(nexusRuns)
    .leftJoin(nexusSchedules, eq(nexusSchedules.id, nexusRuns.scheduleId))
    .where(eq(nexusRuns.id, id));
  if (!found) throw new Problem('notFound');
  const { run, schedule } = found;
  const runs = schedule
    ? await database
        .select()
        .from(nexusRuns)
        .where(eq(nexusRuns.scheduleId, schedule.id))
        .orderBy(desc(nexusRuns.plannedAt))
    : [];
  return {
    run: { ...describeRun(services, run), action: actionOf(run) },
    schedule,
    /** What came later may have replaced it, so it can no longer be decided on. */
    current: mainOf(runs)?.id === id,
  };
}

/** The ones that created a version stay, because they tell that it was automatic. */
export async function purgeNexusRuns({ database, now }: Services) {
  const limit = new Date(now().getTime() - RETENTION_DAYS * 86_400_000);
  await database
    .delete(nexusRuns)
    .where(
      and(
        lt(nexusRuns.plannedAt, limit),
        isNull(nexusRuns.attemptAt),
        isNull(nexusRuns.createdVersionAt),
      ),
    );
}

/** The first ones did not keep it, and their schedule may no longer be there to ask. */
const actionOf = ({ action, deployAt, createdVersionAt }: NexusRun) =>
  action ?? (deployAt ? 'both' : createdVersionAt ? 'create' : 'deploy');
