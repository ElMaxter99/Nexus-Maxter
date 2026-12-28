export type Place = 'pre' | 'pro';

/** Nobody knows how something was done when Nexus did not do it. */
type How = { scheduled: boolean | null; author: string | null };

export type JourneyStep = {
  kind:
    | 'created'
    | 'approval'
    | 'deploying'
    | 'deployed'
    | 'failed'
    | 'skipped'
    | 'returned'
    | 'replaced'
    | 'planned'
    | 'ran';
  environment: Place | null;
  at: Date;
  /** The version that took its place. */
  other: string | null;
  operationId: string | null;
  runId: string | null;
  scheduleId: string | null;
  reason: string | null;
} & How;

export type Reference = { version: string | null; commit: string | null };

export type Launch = Reference &
  How & {
    environment: Place;
    status: 'waiting' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'rejected';
    startedAt: Date;
    finishedAt: Date | null;
    operationId: string | null;
    scheduleId: string | null;
    reason: string | null;
    /** What was there before, when it was to go back. */
    returnedFrom: Reference | null;
  };

/** Something that is known about a version without having been deployed. */
type Fact = Reference & { step: JourneyStep };

export type JourneyState =
  'active' | 'previous' | 'retired' | 'replaced' | 'deploying' | 'approval' | 'failed' | 'pending';

export type Journey = Reference & {
  key: string;
  name: string;
  state: JourneyState;
  /** When it got to where it is, which gives it its place in the history. */
  at: Date;
  created: JourneyStep | null;
  places: Record<Place, JourneyStep | null>;
  planned: JourneyStep | null;
  steps: JourneyStep[];
};

type Facts = {
  /** The environment that every version is meant to reach. */
  goal: Place;
  active: Reference;
  /** Each one with the other commits that its branches were left at. */
  created: (Fact & { tips: string[] })[];
  attempts: Fact[];
  planned: Fact[];
  launches: Launch[];
  nameOf: (reference: Reference) => string;
};

type Group = Reference & {
  created: JourneyStep | null;
  attempts: JourneyStep[];
  planned: JourneyStep | null;
  launches: Launch[];
};

export const journeyStep = (
  step: Pick<JourneyStep, 'kind' | 'at'> & Partial<JourneyStep>,
): JourneyStep => ({
  environment: null,
  scheduled: null,
  author: null,
  other: null,
  operationId: null,
  runId: null,
  scheduleId: null,
  reason: null,
  ...step,
});

const kinds = {
  waiting: 'approval',
  running: 'deploying',
  succeeded: 'deployed',
  failed: 'failed',
  cancelled: 'skipped',
  rejected: 'skipped',
} as const;

function stepOf(launch: Launch): JourneyStep {
  const { environment, status, scheduled, author, operationId, scheduleId, reason } = launch;
  const { startedAt, finishedAt } = launch;
  return journeyStep({
    kind: kinds[status],
    environment,
    at: finishedAt ?? startedAt,
    scheduled,
    author,
    operationId,
    scheduleId,
    reason: status === 'failed' ? reason : null,
  });
}

/** The same version may be known by its tag in one place and by its commit in another. */
function createGroups() {
  const groups: Group[] = [];
  const byVersion = new Map<string, Group>();
  const byCommit = new Map<string, Group>();

  function find({ version, commit }: Reference) {
    const tagged = version ? byVersion.get(version) : undefined;
    if (tagged) return tagged;
    const found = commit ? byCommit.get(commit) : undefined;
    return found && version && found.version ? undefined : found;
  }

  function open(reference: Reference) {
    if (!reference.version && !reference.commit) return undefined;
    let group = find(reference);
    if (!group) {
      group = {
        version: null,
        commit: null,
        created: null,
        attempts: [],
        planned: null,
        launches: [],
      };
      groups.push(group);
    }
    group.version ??= reference.version;
    group.commit ??= reference.commit;
    if (reference.version) byVersion.set(reference.version, group);
    if (reference.commit) byCommit.set(reference.commit, group);
    return group;
  }
  function name(commit: string, group: Group) {
    if (!byCommit.has(commit)) byCommit.set(commit, group);
  }
  return { groups, find, open, name };
}

/** Everything that has happened to each version of a component, and what is still to come. */
export function journeysOf(facts: Facts): Journey[] {
  const { goal, nameOf } = facts;
  const { groups, find, open, name } = createGroups();
  for (const { step, tips, ...reference } of facts.created) {
    const group = open(reference);
    if (!group) continue;
    group.created ??= step;
    for (const tip of tips) name(tip, group);
  }
  const byTag = (one: Launch, other: Launch) => Number(!one.version) - Number(!other.version);
  for (const launch of facts.launches.toSorted(byTag)) open(launch)?.launches.push(launch);
  for (const { step, ...reference } of facts.attempts) find(reference)?.attempts.push(step);
  for (const { step, ...reference } of facts.planned) {
    const group = find(reference);
    if (group) group.planned ??= step;
  }

  const settled = facts.launches
    .filter(({ environment, status }) => environment === goal && status === 'succeeded')
    .sort(byStart);
  const active = find({ ...facts.active, version: null }) ?? find(facts.active);
  const births = new Map(
    groups.map((group) => {
      const starts = group.launches.map(({ startedAt }) => +startedAt);
      return [group, group.created ? +group.created.at : Math.min(...starts)];
    }),
  );
  const bornAt = (group: Group) => births.get(group) ?? 0;
  const takenBy = (kind: 'returned' | 'replaced', launch: Launch): JourneyStep => ({
    ...stepOf(launch),
    kind,
    other: nameOf(find(launch) ?? launch),
  });

  return groups.flatMap((group) => {
    const own = group.launches.toSorted(byStart).map(stepOf);
    const reached = own.some(
      ({ kind, environment }) => kind === 'deployed' && environment === goal,
    );
    const returns = settled
      .filter(({ returnedFrom }) => returnedFrom && find(returnedFrom) === group)
      .map((launch) => takenBy('returned', launch));
    const born = bornAt(group);
    const replacement =
      reached || group === active
        ? undefined
        : settled.find((launch) => {
            const other = find(launch);
            return other && other !== group && bornAt(other) > born && !launch.returnedFrom;
          });
    const done = [...own, ...group.attempts].sort(byMoment);
    const past = [
      ...done,
      ...returns,
      ...(replacement ? [takenBy('replaced', replacement)] : []),
    ].sort(byMoment);
    const placeOf = (name: Place) =>
      ['deployed', 'deploying', 'approval']
        .map((wanted) =>
          own.findLast(({ kind, environment }) => kind === wanted && environment === name),
        )
        .find(Boolean) ?? null;
    const places = { pre: placeOf('pre'), pro: placeOf('pro') };
    const last = done.at(-1);
    const state = (): JourneyState => {
      if (own.some(({ kind }) => kind === 'deploying')) return 'deploying';
      if (own.some(({ kind }) => kind === 'approval')) return 'approval';
      if (group === active) return 'active';
      if (reached) return past.at(-1)?.kind === 'returned' ? 'retired' : 'previous';
      if (replacement) return 'replaced';
      return last?.kind === 'failed' ? 'failed' : 'pending';
    };
    const { version, commit, created } = group;
    const planned = state() === 'pending' || state() === 'failed' ? group.planned : null;
    const main = places[goal]?.kind === 'deployed' ? places[goal] : (last ?? created);
    const key = version ?? commit;
    if (!main || !key) return [];
    return [
      {
        key,
        name: nameOf(group),
        version,
        commit,
        state: state(),
        at: main.at,
        created,
        places,
        planned,
        steps: [...(created ? [created] : []), ...past, ...(planned ? [planned] : [])],
      },
    ];
  });
}

const byStart = (one: Launch, other: Launch) => +one.startedAt - +other.startedAt;
const byMoment = (one: JourneyStep, other: JourneyStep) => +one.at - +other.at;
