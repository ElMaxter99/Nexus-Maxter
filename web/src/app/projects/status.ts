import { isActive, remainingText } from '../ci/ci';
import {
  type CiSummary,
  calm,
  describeCi,
  joined,
  minutesLeft,
  passedText,
  type Situation,
  shortened,
} from '../ci/situation';
import { elapsed } from '../core/text';
import type { EnvironmentName, StageStatus } from '../deploy/deployment';
import { environmentLabel, inSentence, longDuration, versionName } from '../deploy/wording';
import type { Target } from '../ui/target-icon';

export type Ongoing = Deploying | { componentId: string; status: 'unknown' };

export type Deploying = {
  componentId: string;
  /** Null when it was launched outside Nexus. */
  id: string | null;
  environment: EnvironmentName;
  kind: 'deploy' | 'rollback';
  status: 'running' | 'waiting';
  /** GitHub has it, but it waits for its turn. */
  queued?: boolean;
  version: string | null;
  commit: string | null;
  number: number | null;
  stages: { id: string; status: StageStatus }[];
  startedAt: string;
  /** In seconds. */
  usual: number | null;
};

export type KnownCi = CiSummary & {
  componentId: string;
  repository: string | null;
  branch: string | null;
};
export type RequiredCi = KnownCi | { componentId: string; status: 'unknown' };

/** Components of the same repository may not wait for the same workflows. */
export const usualKey = ({ componentId, commit }: Pick<KnownCi, 'componentId' | 'commit'>) =>
  `${componentId} ${commit}`;

type Tracked = { id: string; name: string; target: Target };

export type StatusRow = Omit<Situation, 'state'> & {
  state: Situation['state'] | 'unknown';
  key: string;
  /** Empty when there is nothing to tell apart. */
  names: string;
  label: string;
};

export type Known = {
  /** Null when Nexus does not answer. */
  ongoing: Ongoing[] | null;
  /** Null when GitHub could not be asked. */
  ci: RequiredCi[] | null;
  /** In seconds, by `usualKey`. */
  usual: Partial<Record<string, number | null>>;
  /** The version that is ready to be created. */
  ready?: string | null | undefined;
  now: number;
};

type Row = Omit<StatusRow, 'names' | 'label'> & { rank: number; members: string[] };

const ranks = { blocked: 0, approval: 1, deploying: 2, ci: 3, unknown: 4, free: 5 };
const labels = {
  free: ['Libre', 'Libres'],
  busy: ['Ocupado', 'Ocupados'],
  blocked: ['Bloqueado', 'Bloqueados'],
  unknown: ['Sin datos', 'Sin datos'],
} as const;
const usesCi: Target[] = ['server', 'mobile', 'npm'];

/** One row for each deployment or component that is not free, and the free ones together at the end. */
export function describeStatus(components: Tracked[], known: Known): StatusRow[] {
  const rows = new Map<string, Row>();
  for (const component of components) {
    for (const row of describeComponent(component, known)) {
      const same = rows.get(row.key);
      if (same) same.members.push(component.name);
      else rows.set(row.key, row);
    }
  }
  const isWhole = rows.size === 1;
  const isAnonymous = ({ state }: Row) =>
    components.length === 1 || (isWhole && (state === 'free' || state === 'unknown'));
  return [...rows.values()]
    .toSorted((one, other) => one.rank - other.rank)
    .map((row) => ({ row, names: isAnonymous(row) ? [] : row.members }))
    .map(({ row: { rank: _, members: __, ...row }, names }) => ({
      ...row,
      ...(isWhole && row.state === 'free' && { detail: describeFree(known) }),
      names: listed(names),
      label:
        isWhole &&
        row.state === 'unknown' &&
        known.ongoing?.every(({ status }) => status !== 'unknown')
          ? 'Sin datos de la CI'
          : labels[row.state][names.length > 1 ? 1 : 0],
    }));
}

/** Whether the next version still has to wait for its CI. */
export const waitsForCi = (ci: RequiredCi[] | null | undefined) =>
  !!ci?.some(({ status }) => status !== 'passed' && status !== 'unknown');

function describeComponent(component: Tracked, known: Known): Row[] {
  const { id, name, target } = component;
  const deployments = (known.ongoing ?? []).filter(
    (one): one is Deploying => one.componentId === id && one.status !== 'unknown',
  );
  if (deployments.length === 0) return [describeAtRest(component, known)];
  return deployments.toSorted(proFirst).map((deployment) => {
    const isWaiting = deployment.status === 'waiting';
    const describe = isWaiting ? describeApproval : describeDeployment;
    return {
      ...describe(deployment, target, known.now),
      rank: isWaiting ? ranks.approval : ranks.deploying,
      key: `${id} ${deployment.environment}`,
      members: [name],
    };
  });
}

const proFirst = (one: Deploying, other: Deploying) =>
  Number(one.environment === 'pre') - Number(other.environment === 'pre');

function describeAtRest(component: Tracked, { ongoing, ci, usual, now }: Known): Row {
  const { id, name, target } = component;
  const isLost = ongoing?.some(({ componentId }) => componentId === id);
  const own = ci?.find(({ componentId }) => componentId === id);
  if (isLost || own?.status === 'unknown' || !ongoing || (!ci && usesCi.includes(target))) {
    return {
      ...calm,
      state: 'unknown',
      dot: 'unknown',
      reason: '',
      detail: '',
      rank: ranks.unknown,
      key: 'unknown',
      members: [name],
    };
  }
  if (own && own.status !== 'passed') {
    return {
      ...describeCi(own, { branch: own.branch, usual: usual[usualKey(own)] ?? null, now }),
      link:
        target === 'npm' ? ['/libraries', id, 'publish'] : ['/components', id, 'versions', 'new'],
      rank: isActive(own) ? ranks.ci : ranks.blocked,
      key: [own.repository, own.commit, own.status].join(' '),
      members: [name],
    };
  }
  return {
    ...calm,
    state: 'free',
    dot: 'passed',
    reason: '',
    detail: '',
    rank: ranks.free,
    key: 'free',
    members: [name],
  };
}

function describeFree({ ci, ready, now }: Known) {
  const passed = (ci ?? []).flatMap((one) =>
    one.status === 'passed' && one.finishedAt ? [one.finishedAt] : [],
  );
  const last = passed.toSorted().at(-1);
  if (ready) return joined(`${ready} lista`, last ? 'CI en verde' : '');
  return last ? passedText(last, now) : '';
}

function describeApproval(deployment: Deploying, target: Target, now: number): Situation {
  const when = elapsed(deployment.startedAt, new Date(now));
  return {
    ...calm,
    state: 'busy',
    dot: 'approval',
    reason: `${nameOf(deployment, target)} por aprobar ${placeOf(deployment, target)}`,
    detail: when,
    short: when,
    link: linkOf(deployment, target),
  };
}

function describeQueued(deployment: Deploying, target: Target, now: number): Situation {
  const when = elapsed(deployment.startedAt, new Date(now));
  return {
    ...calm,
    state: 'busy',
    dot: 'queued',
    reason: `${nameOf(deployment, target)} en cola para ${environmentLabel(deployment.environment)}`,
    detail: when,
    short: when,
    link: linkOf(deployment, target),
  };
}

function describeDeployment(deployment: Deploying, target: Target, now: number): Situation {
  if (deployment.queued) return describeQueued(deployment, target, now);
  const { kind, version, commit, stages, startedAt, usual } = deployment;
  const action =
    target === 'npm' ? 'Publicando' : kind === 'rollback' ? 'Volviendo a' : 'Desplegando';
  const name = version || commit ? inSentence(nameOf(deployment, target)) : '';
  const minutes = minutesLeft(startedAt, usual, now);
  const left = minutes ? remainingText(minutes) : '';
  const time = longDuration(startedAt, null, now);
  const done = stages.filter(({ status }) => status === 'succeeded' || status === 'skipped');
  const step = Math.min(done.length + 1, stages.length);
  const hasSteps = stages.length > 1;
  const steps = `Paso ${step} de ${stages.length}`;
  return {
    ...calm,
    state: 'busy',
    dot: 'running',
    reason: [action, name, placeOf(deployment, target)].filter(Boolean).join(' '),
    detail: joined(hasSteps ? steps : time, left),
    short: shortened(left) || (hasSteps ? steps : time),
    percent: hasSteps
      ? Math.round(((step - 0.5) / stages.length) * 100)
      : timePercent(startedAt, usual, now),
    link: linkOf(deployment, target),
  };
}

const ALMOST = 96;

function timePercent(startedAt: string, usual: number | null, now: number) {
  if (!usual) return null;
  const seconds = Math.max(0, now - Date.parse(startedAt)) / 1000;
  return Math.min(ALMOST, Math.round((seconds / usual) * 100));
}

const nameOf = (deployment: Deploying, target: Target) =>
  target === 'npm' && deployment.version
    ? `v${deployment.version.replace(/^v/, '')}`
    : versionName(deployment, target);

const placeOf = ({ environment }: Deploying, target: Target) =>
  target === 'npm' ? 'en npm' : `en ${environmentLabel(environment)}`;

function linkOf({ id, componentId }: Deploying, target: Target) {
  if (!id) return null;
  return target === 'npm' ? ['/libraries', componentId, 'publications', id] : ['/operations', id];
}

const conjunction = new Intl.ListFormat('es', { type: 'conjunction' });
const listed = (members: string[]) =>
  conjunction.format(
    members.length > 3 ? [...members.slice(0, 2), `${members.length - 2} más`] : members,
  );
