import { and, desc, eq } from 'drizzle-orm';
import { findComponent, findProject } from '../db/projects';
import { deployments, operations, scheduleRuns, schedules, users, versions } from '../db/schema';
import { versionLabel } from '../domain/names';
import { findNote, includes } from '../domain/release-notes';
import {
  type Journey,
  type JourneyStep,
  journeyStep,
  journeysOf,
  type Launch,
  type Place,
  type Reference,
} from '../domain/version-journey';
import { tipOf } from '../domain/version-plan';
import { listVersions } from '../domain/versions';
import { Problem } from '../http/problem';
import { collectNotes, type Range } from '../operations/notes';
import { showsNumber } from '../operations/numbers';
import { openingFor } from '../schedules/closed-times';
import { describeOwner } from '../schedules/schedules';
import { canBeScheduled } from '../schedules/targets';
import type { Services } from '../services';

const SHOWN_DAYS = 365;
const MAX_DEPLOYMENTS = 1_000;

type Component = NonNullable<Awaited<ReturnType<typeof findComponent>>>;
type Facts = Awaited<ReturnType<typeof readFacts>>;
type Run = Facts['runs'][number];

/** Every version of the components of a project, with the runs that did not end in one. */
export async function describeHistory(
  services: Services,
  userId: string,
  projectId: string,
  search = '',
) {
  const project = await findProject(services.database, userId, projectId);
  if (!project) throw new Problem('notFound');
  const found = project.components.filter(({ target }) => target !== 'npm');
  const parts = await Promise.all(
    found.map(async (component) => {
      const facts = await readFacts(services, component);
      const { journeys, rangeOf, goal } = await readJourneys(services, component, facts);
      const { hits, incomplete } = await searchIn(services, component, search, journeys, rangeOf);
      const told = journeys.flatMap(({ commit: _, version: __, steps, ...journey }) => {
        const hit = hits.get(journey.key);
        if (search && hit === undefined) return [];
        const id = `${component.id}/${journey.key}`;
        const last = steps.findLast(({ kind }) => kind === 'failed');
        const failure = journey.state === 'failed' ? (last?.reason ?? null) : null;
        const details = { id, component: component.id, action: null, hit: hit ?? null };
        return [{ ...journey, ...details, goal, failure, ways: waysOf(steps) }];
      });
      const loose = search ? [] : describeLooseRuns(facts, component, goal, journeys);
      return { entries: [...told, ...loose], incomplete };
    }),
  );
  const since = services.now().getTime() - SHOWN_DAYS * 86_400_000;
  return {
    components: found.map(({ id, name, target }) => ({ id, name, target })),
    entries: parts
      .flatMap(({ entries }) => entries)
      .filter(({ at }) => +at >= since)
      .sort((one, other) => +other.at - +one.at),
    incomplete: parts.some(({ incomplete }) => incomplete),
  };
}

export async function describeVersionJourney(
  services: Services,
  userId: string,
  componentId: string,
  key: string,
) {
  const component = await findComponent(services.database, userId, componentId);
  if (!component) throw new Problem('notFound');
  const facts = await readFacts(services, component);
  const { journeys, rangeOf, goal, deployed } = await readJourneys(services, component, facts);
  const journey =
    journeys.find((one) => one.key === key) ?? journeys.find(({ commit }) => commit === key);
  if (!journey) throw new Problem('notFound');

  const range = rangeOf(journey);
  const { notesOf, failure } = await collectNotes(services, component, range ? [range] : []);
  const own = deployed.find(({ commit }) => commit === journey.commit);
  const active = deployed.findIndex((version) => version.active);
  const previous = deployed.slice(active + 1).find(({ returnMethod }) => returnMethod);
  const canReturn = component.target !== 'mobile';
  const waiting = facts.runs.find((run) => isWaitingFor(run, journey));
  const scheduleId = journey.steps.findLast((step) => step.scheduleId)?.scheduleId;
  const isThere = facts.schedules.some(({ id, deletedAt }) => id === scheduleId && !deletedAt);
  const head = journey.version ?? journey.commit;
  const { commit: _, ...shown } = journey;
  return {
    ...shown,
    component: {
      id: component.id,
      name: component.name,
      target: component.target,
      projectId: component.projectId,
    },
    goal,
    notes: notesOf(range),
    notesFailure: failure,
    changesUrl: range
      ? `https://github.com/${component.repository}/compare/${range.base}...${range.head}`
      : `https://github.com/${component.repository}/commit/${head}`,
    url: own && !own.expired ? own.url : null,
    returnTo: canReturn && own?.returnMethod ? returnTo(own) : null,
    previous:
      canReturn && journey.state === 'active' && previous
        ? { ...returnTo(previous), name: nameIn(component, deployed)(previous) }
        : null,
    deployable: canDeploy(component, goal, journey) ? { environment: goal, ref: head } : null,
    schedule: scheduleId && isThere ? await describeOwner(services, userId, scheduleId) : null,
    scheduledBy: facts.username,
    waiting: waiting ? { id: waiting.id, scheduleId: waiting.scheduleId } : null,
  };
}

const returnTo = ({ externalId, returnMethod }: ReturnType<typeof listVersions>[number]) => ({
  externalId,
  method: returnMethod,
});

function canDeploy(component: Component, goal: Place, { version }: Reference) {
  const place = component.environments.find(({ name }) => name === goal);
  if (!place || !canBeScheduled(component, place)) return false;
  return place.workflowAccepts !== 'tag' || version !== null;
}

async function readFacts({ database }: Services, { userId, id }: Component) {
  const [created, launched, deployed, runs, found, [user]] = await Promise.all([
    database
      .select()
      .from(versions)
      .where(
        and(
          eq(versions.userId, userId),
          eq(versions.componentId, id),
          eq(versions.status, 'created'),
        ),
      )
      .orderBy(desc(versions.createdAt)),
    database
      .select()
      .from(operations)
      .where(and(eq(operations.userId, userId), eq(operations.componentId, id)))
      .orderBy(desc(operations.createdAt))
      .limit(MAX_DEPLOYMENTS),
    database
      .select()
      .from(deployments)
      .where(and(eq(deployments.userId, userId), eq(deployments.componentId, id)))
      .orderBy(desc(deployments.createdAt))
      .limit(MAX_DEPLOYMENTS),
    database
      .select()
      .from(scheduleRuns)
      .where(and(eq(scheduleRuns.userId, userId), eq(scheduleRuns.componentId, id)))
      .orderBy(desc(scheduleRuns.plannedAt)),
    database
      .select()
      .from(schedules)
      .where(and(eq(schedules.userId, userId), eq(schedules.componentId, id))),
    database.select({ username: users.username }).from(users).where(eq(users.id, userId)),
  ]);
  return { created, launched, deployed, runs, schedules: found, username: user?.username ?? null };
}

async function readJourneys(services: Services, component: Component, facts: Facts) {
  const goal: Place = component.environments.some(({ name }) => name === 'pro') ? 'pro' : 'pre';
  const place = component.environments.find(({ name }) => name === goal);
  const deployedTo = (name: Place) =>
    listVersions(
      component.target,
      facts.deployed.flatMap(({ environment, status, commit, number, ...release }) =>
        environment === name && status === 'succeeded' && commit && number
          ? [{ ...release, commit, number }]
          : [],
      ),
      (name === goal && place?.deployedCommit) || null,
      services.now(),
    );
  const deployed = deployedTo(goal);
  const journeys = journeysOf({
    goal,
    active: { version: place?.deployedVersion ?? null, commit: place?.deployedCommit ?? null },
    created: facts.created.map((version) => ({
      version: version.tag,
      commit: tipOf(version, version.target) || null,
      tips: [version.commit, ...version.merges.flatMap(({ commit }) => commit ?? [])],
      step: journeyStep({
        kind: 'created',
        at: version.finishedAt ?? version.createdAt,
        ...howOf(facts, version.trigger),
        scheduleId:
          facts.runs.find(({ versionId }) => versionId === version.id)?.scheduleId ?? null,
      }),
    })),
    attempts: facts.runs.flatMap((run) => attemptOf(facts, run) ?? []),
    planned: await readPlanned(services, component, facts, goal),
    launches: launchesOf(facts),
    nameOf: nameIn(component, deployed),
  });

  const before = new Map(
    [...(goal === 'pro' ? deployedTo('pre') : []), ...deployed].map((version) => [
      version.commit,
      version.previousCommit,
    ]),
  );
  const reached = new Set(deployed.map(({ commit }) => commit));
  const tags = new Map(facts.created.map(({ tag, previousTag }) => [tag, previousTag]));
  /** What it added to the one before it, wherever that one is known from. */
  const rangeOf = ({ version, commit }: Reference): Range | null => {
    const head = commit ?? version;
    const tagBefore = version && tags.get(version);
    const base = (commit && reached.has(commit) && before.get(commit)) || tagBefore;
    const found = base || (commit && before.get(commit));
    return found && head ? { base: found, head } : null;
  };
  return { journeys, goal, deployed, rangeOf };
}

const howOf = ({ username }: Facts, trigger: 'manual' | 'schedule') =>
  trigger === 'schedule'
    ? { scheduled: true, author: null }
    : { scheduled: false, author: username };

/** What Vercel and Render deploy has no tag, so it is called by its number in PRO. */
function nameIn(component: Component, deployed: ReturnType<typeof listVersions>) {
  const numbers = new Map(deployed.map(({ commit, number }) => [commit, number]));
  return ({ version, commit }: Reference) => {
    const number =
      commit && showsNumber(component, { name: 'pro' }) ? numbers.get(commit) : undefined;
    return versionLabel({ version, commit, number: number ?? null }) ?? '';
  };
}

/** What Nexus launched, and what reached the provider without it. */
function launchesOf(facts: Facts): Launch[] {
  const launched = facts.launched.map((operation): Launch => {
    const { version, commit, environment, status, createdAt, finishedAt } = operation;
    return {
      version,
      commit,
      environment,
      status,
      startedAt: createdAt,
      finishedAt,
      operationId: operation.id,
      scheduleId:
        facts.runs.find(({ operationId }) => operationId === operation.id)?.scheduleId ?? null,
      reason: operation.failure,
      returnedFrom:
        operation.kind === 'rollback'
          ? { version: operation.replacedVersion, commit: operation.replacedCommit }
          : null,
      ...howOf(facts, operation.trigger),
    };
  });
  /** Going back at once uses a deployment that was already there. */
  const known = new Set(
    facts.launched.flatMap(({ method, environment, externalId }) =>
      externalId && method !== 'instant' ? [`${environment}/${externalId}`] : [],
    ),
  );
  const outside = facts.deployed
    .filter(({ environment, externalId }) => !known.has(`${environment}/${externalId}`))
    .map(
      ({ version, commit, environment, status, createdAt }): Launch => ({
        version,
        commit,
        environment,
        status,
        startedAt: createdAt,
        finishedAt: null,
        operationId: null,
        scheduleId: null,
        reason: null,
        returnedFrom: null,
        scheduled: null,
        author: null,
      }),
    );
  return [...launched, ...outside];
}

/** One that could not create its version only has the number that it wanted. */
const isAbout = ({ action, taggedAt }: Run) => action === 'deploy' || taggedAt !== null;

const referenceOf = ({ tag, content, commit }: Run): Reference => ({
  version: tag ?? content,
  commit,
});

/** What a schedule did about a version without launching anything. */
function attemptOf(facts: Facts, run: Run) {
  const { id: runId, scheduleId, status, reason, startedAt, operationId, action } = run;
  if (operationId || !isAbout(run) || (status !== 'failed' && status !== 'skipped')) return null;
  const skipped = status === 'skipped';
  return {
    ...referenceOf(run),
    step: journeyStep({
      kind: skipped ? 'skipped' : 'failed',
      environment: action === 'deploy' ? run.environment : 'pro',
      at: startedAt,
      ...howOf(facts, skipped ? 'manual' : 'schedule'),
      runId,
      scheduleId,
      reason: skipped ? null : reason,
    }),
  };
}

const isWaitingFor = (run: Run, { version, commit }: Reference) => {
  const reference = referenceOf(run);
  return (
    (run.status === 'waiting' || run.status === 'approval') &&
    run.taggedAt !== null &&
    (version ? reference.version === version : commit !== null && reference.commit === commit)
  );
};

async function readPlanned(services: Services, component: Component, facts: Facts, goal: Place) {
  const waiting = facts.runs
    .filter(({ status, taggedAt }) => (status === 'waiting' || status === 'approval') && taggedAt)
    .map((run) => ({
      ...referenceOf(run),
      step: journeyStep({
        kind: 'planned',
        environment: 'pro',
        at: run.deployAt ?? run.startedAt,
        scheduled: true,
        runId: run.id,
        scheduleId: run.scheduleId,
      }),
    }));
  const active = facts.schedules
    .filter(
      ({ action, status, environment, deletedAt, latest, commit }) =>
        action === 'deploy' &&
        status === 'active' &&
        environment === goal &&
        !deletedAt &&
        (latest || commit),
    )
    .sort((one, other) => +one.nextRunAt - +other.nextRunAt);
  const newest = facts.created[0];
  const coming = await Promise.all(
    active.map(async (schedule) => {
      const { userId, latest, environment, movedTo, nextRunAt } = schedule;
      const { at } = await openingFor(
        services,
        { userId, componentId: component.id, environment },
        movedTo ?? nextRunAt,
      );
      return {
        version: latest ? (newest?.tag ?? null) : schedule.version,
        commit: latest ? null : schedule.commit,
        step: journeyStep({
          kind: 'planned',
          environment,
          at: at ?? nextRunAt,
          scheduled: true,
          scheduleId: schedule.id,
        }),
      };
    }),
  );
  return [...waiting, ...coming];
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
function describeLooseRuns(facts: Facts, component: Component, goal: Place, journeys: Journey[]) {
  const known = new Set(journeys.flatMap(({ version, commit }) => [version, commit]));
  return facts.runs.flatMap((run) => {
    const { id, status, plannedAt, reason, scheduleId, environment, operationId } = run;
    if (!(status in looseStates) || operationId) return [];
    const { version, commit } = referenceOf(run);
    const isTold = isAbout(run) && (known.has(version) || (commit !== null && known.has(commit)));
    if (isTold && status !== 'unchanged') return [];
    const action = run.action ?? 'both';
    const deploys = action === 'deploy';
    const step = journeyStep({
      kind: 'ran',
      environment: deploys ? environment : null,
      at: plannedAt,
      scheduled: true,
      runId: id,
      scheduleId,
      reason,
    });
    return [
      {
        id,
        component: component.id,
        key: null,
        name: null,
        goal,
        action,
        state: looseStates[status as keyof typeof looseStates],
        at: plannedAt,
        created: deploys ? null : step,
        places: {
          pre: deploys && environment === 'pre' ? step : null,
          pro: deploys && environment !== 'pre' ? step : null,
        },
        planned: null,
        ways: waysOf([step]),
        failure: status === 'failed' ? reason : null,
        hit: null,
      },
    ];
  });
}

/** Whether somebody did some of it by hand, and whether Nexus did some of it by itself. */
function waysOf(steps: JourneyStep[]) {
  const own = steps.filter(({ kind }) => kind !== 'returned' && kind !== 'replaced');
  return {
    hand: own.some(({ scheduled }) => scheduled === false),
    scheduled: own.some(({ scheduled }) => scheduled),
  };
}

async function searchIn(
  services: Services,
  component: Component,
  search: string,
  journeys: Journey[],
  rangeOf: (reference: Reference) => Range | null,
) {
  const hits = new Map<string, string | null>();
  if (!search) return { hits, incomplete: false };
  const ranges = new Map(journeys.map((journey) => [journey.key, rangeOf(journey)]));
  const { notesOf, incomplete } = await collectNotes(
    services,
    component,
    [...ranges.values()].filter((range) => range !== null),
  );
  for (const { key, name } of journeys) {
    const hit = findNote(notesOf(ranges.get(key) ?? null), search);
    if (hit || includes(name, search)) hits.set(key, hit);
  }
  return { hits, incomplete };
}
