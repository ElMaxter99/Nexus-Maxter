import { isNewer } from './nexus-versions';
import type { RunReason } from './rules';

type Reason = RunReason | 'irreversible' | 'token';
/** Nobody knows how something was done when Nexus did not do it. */
type How = { scheduled: boolean | null; author: string | null };

export type JourneyStep = {
  kind:
    | 'created'
    | 'published'
    | 'deploying'
    | 'deployed'
    | 'failed'
    | 'skipped'
    | 'returned'
    | 'replaced'
    | 'planned'
    | 'ran';
  at: string;
  /** The version that took its place. */
  other: string | null;
  deploymentId: string | null;
  runId: string | null;
  reason: Reason | null;
  /** Nexus went back by itself because the new version did not answer. */
  returned: boolean;
} & How;

export type Launch = How & {
  id: string;
  version: string | null;
  outcome: string;
  startedAt: string;
  finishedAt: string;
  runId: string | null;
  reason: Reason | null;
  returned: boolean;
};

export type JourneyState =
  'installed' | 'deployed' | 'retired' | 'pending' | 'deploying' | 'failed' | 'replaced';

type Facts = {
  version: string;
  installed: string;
  origin: JourneyStep;
  /** Every deployment, from the first to the last. */
  launches: Launch[];
  /** What the schedules did about this version without reaching GitHub. */
  attempts: JourneyStep[];
  planned: JourneyStep | null;
};

export const journeyStep = (
  step: Pick<JourneyStep, 'kind' | 'at'> & Partial<JourneyStep>,
): JourneyStep => ({
  scheduled: null,
  author: null,
  other: null,
  deploymentId: null,
  runId: null,
  reason: null,
  returned: false,
  ...step,
});

const byDate = (one: JourneyStep, other: JourneyStep) => Date.parse(one.at) - Date.parse(other.at);

function stepOf(launch: Launch): JourneyStep {
  const { id: deploymentId, outcome, startedAt, finishedAt, ...how } = launch;
  const { scheduled, author, runId, reason, returned } = how;
  const running = outcome === 'running';
  return journeyStep({
    kind: running ? 'deploying' : outcome === 'succeeded' ? 'deployed' : 'failed',
    at: running ? startedAt : finishedAt,
    scheduled,
    author,
    deploymentId,
    runId,
    reason,
    returned,
  });
}

/** Everything that has happened to a version, and what is still to come. */
export function journeyOf({ version, installed, origin, launches, attempts, planned }: Facts) {
  const settled = launches.filter((launch) => launch.outcome === 'succeeded' && launch.version);
  const takenBy = (kind: 'returned' | 'replaced', launch: Launch): JourneyStep => ({
    ...stepOf(launch),
    kind,
    other: launch.version,
  });
  const own = launches.filter((launch) => launch.version === version).map(stepOf);
  const returns = settled.flatMap((launch, position) => {
    const next = settled[position + 1];
    return launch.version === version && next?.version && isNewer(version, next.version)
      ? [takenBy('returned', next)]
      : [];
  });
  const deployed = own.find(({ kind }) => kind === 'deployed') ?? null;
  const replacement = settled.find(
    (launch) =>
      launch.version &&
      isNewer(launch.version, version) &&
      Date.parse(launch.finishedAt) >= Date.parse(origin.at),
  );
  const replaced =
    !deployed && isNewer(installed, version) && replacement
      ? [takenBy('replaced', replacement)]
      : [];
  const past = [...own, ...attempts, ...returns, ...replaced].sort(byDate);
  const running = own.find(({ kind }) => kind === 'deploying') ?? null;
  const last = past.at(-1);
  const state = (): JourneyState => {
    if (running) return 'deploying';
    if (version === installed) return 'installed';
    if (deployed) return isNewer(version, installed) ? 'retired' : 'deployed';
    if (isNewer(installed, version)) return 'replaced';
    return last?.kind === 'failed' ? 'failed' : 'pending';
  };
  return {
    state: state(),
    created: origin,
    deployed: deployed ?? running,
    failure: state() === 'failed' && last ? last : null,
    planned,
    steps: [origin, ...past, ...(planned ? [planned] : [])],
  };
}
