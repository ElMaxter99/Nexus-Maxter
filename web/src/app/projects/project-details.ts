import type { Badge } from '../ui/badge';
import type { IconName } from '../ui/icons';
import type { Target } from '../ui/target-icon';

export type EnvironmentName = 'pre' | 'pro';
export type DeploymentStatus = 'running' | 'succeeded' | 'failed' | 'cancelled';

export type State =
  | {
      kind:
        | 'unknown'
        | 'neverDeployed'
        | 'upToDate'
        | 'newerThanBranch'
        | 'running'
        | 'failed'
        | 'neverPublished'
        | 'awaitingApproval';
    }
  | { kind: 'pending' | 'diverged' | 'needsNewVersion'; commits: number }
  | { kind: 'readyToPublish' | 'newerThanRepository'; version: string };

export type Approval = { id: string; version: string | null; commit: string | null };

export type FailingProvider = 'github' | 'vercel' | 'render' | 'npm';

export type ComponentSummary = {
  id: string;
  name: string;
  target: Target;
  state: State;
  approval: Approval | null;
  checkFailure: string | null;
  failingProvider?: FailingProvider | null;
};

export type ProjectSummary = {
  id: string;
  name: string;
  lastActivityAt: string | null;
  components: ComponentSummary[];
};

export type Environment = {
  name: EnvironmentName;
  branch: string | null;
  workflow?: string | null;
  url: string | null;
  deployed: {
    version: string | null;
    number: number | null;
    commit: string | null;
    title: string | null;
    at: string | null;
  } | null;
  available: { version: string | null; commit: string | null };
  state: State;
  lastStatus: DeploymentStatus | null;
  checkedAt: string | null;
  checkFailure: string | null;
  failingProvider?: FailingProvider | null;
};

export type ComponentDetails = {
  id: string;
  projectId: string;
  name: string;
  target: Target;
  repository: string | null;
  package?: string;
  state: State;
  approval: Approval | null;
  environments: Environment[];
};

export type Deployment = {
  id: string;
  environment: EnvironmentName;
  number: number | null;
  version: string | null;
  commit: string | null;
  branch: string | null;
  title: string | null;
  status: DeploymentStatus;
  url: string | null;
  createdAt: string;
  active: boolean;
};

export type FullComponent = ComponentDetails & {
  usesTemplate: boolean;
  /** The branch its versions come from, or null while nobody has said how they are created. */
  versionSource?: string | null;
  project: { id: string; name: string };
  deployments: Deployment[];
};

export type ProjectDetails = {
  id: string;
  name: string;
  telegramAlerts?: boolean;
  components: ComponentDetails[];
};

export type Dependent = {
  id: string;
  name: string;
  target: Target;
  range: string | null;
  through: string | null;
};

export type Commit = { commit: string; title: string; url: string; createdAt: string | null };

type BadgeKind = ReturnType<Badge['kind']>;
export type StateBadge = { kind: BadgeKind; label: string; icon?: IconName };

export const targetNames: Record<Target, string> = {
  server: 'GitHub Actions',
  mobile: 'GitHub Actions',
  vercel: 'Vercel',
  render: 'Render',
  npm: 'npm',
};

export const providerNames: Record<Target, string> = {
  server: 'GitHub',
  mobile: 'GitHub',
  vercel: 'Vercel',
  render: 'Render',
  npm: 'npm',
};

export function stateBadge(state: State): StateBadge {
  switch (state.kind) {
    case 'awaitingApproval':
      return { kind: 'wait', label: 'Por aprobar' };
    case 'pending':
    case 'diverged':
      return { kind: 'wait', label: `${state.commits} por desplegar` };
    case 'readyToPublish':
    case 'needsNewVersion':
      return { kind: 'wait', label: 'Por publicar' };
    case 'neverPublished':
      return { kind: 'new', label: 'Sin publicar', icon: 'plus' };
    case 'running':
      return { kind: 'run', label: 'Desplegando' };
    case 'failed':
      return { kind: 'bad', label: 'Fallo' };
    case 'neverDeployed':
      return { kind: 'off', label: 'Sin desplegar' };
    case 'unknown':
      return { kind: 'off', label: 'Sin datos' };
    default:
      return { kind: 'ok', label: 'Al día' };
  }
}

const targetOrder: Target[] = ['server', 'render', 'vercel', 'mobile', 'npm'];

export const targetsOf = (components: { target: Target }[]) =>
  targetOrder.filter((target) => components.some((component) => component.target === target));

export function summaryBadges(
  components: Pick<ComponentSummary, 'state' | 'checkFailure'>[],
): StateBadge[] {
  const states = components.map(
    ({ state, checkFailure }): State => (checkFailure ? { kind: 'unknown' } : state),
  );
  const count = (...kinds: State['kind'][]) =>
    states.filter(({ kind }) => kinds.includes(kind)).length;
  const commits = states.reduce(
    (total, state) =>
      state.kind === 'pending' || state.kind === 'diverged' ? total + state.commits : total,
    0,
  );
  const failures = count('failed');
  const badges: [number, BadgeKind, string][] = [
    [count('awaitingApproval'), 'wait', 'por aprobar'],
    [failures, 'bad', failures === 1 ? 'fallo' : 'fallos'],
    [count('running'), 'run', 'desplegando'],
    [commits, 'wait', 'por desplegar'],
    [count('readyToPublish', 'needsNewVersion', 'neverPublished'), 'wait', 'por publicar'],
    [count('neverDeployed'), 'off', 'sin desplegar'],
    [count('unknown'), 'off', 'sin datos'],
  ];
  const visible = badges.flatMap(([amount, kind, label]) =>
    amount > 0 ? [{ kind, label: `${amount} ${label}` }] : [],
  );
  return visible.length > 0 || states.length === 0 ? visible : [{ kind: 'ok', label: 'Correcto' }];
}

export const componentLabel = (project: string, component: string) =>
  component.toLowerCase().startsWith(project.toLowerCase())
    ? component
    : `${project} · ${component}`;

export const shortCommit = (commit: string) => commit.slice(0, 7);

export function versionLabel(
  { version, number, commit }: Pick<Deployment, 'version' | 'number' | 'commit'>,
  environment: EnvironmentName,
) {
  if (version) return version;
  if (number && environment === 'pro') return `N.º ${number}`;
  return commit ? shortCommit(commit) : 'Manual';
}

export function deployedLabel({ deployed, state, name }: Environment) {
  if (deployed) return versionLabel(deployed, name);
  return state.kind === 'unknown' ? 'Manual' : undefined;
}

/** Production goes first: it is what people look for. */
export const byImportance = (one: Environment, other: Environment) =>
  other.name.localeCompare(one.name);

export const lastCheck = ({ environments }: Pick<ComponentDetails, 'environments'>) =>
  environments.map(({ checkedAt }) => checkedAt).find((checkedAt) => checkedAt !== null) ?? null;

export const checkFailure = ({ environments }: Pick<ComponentDetails, 'environments'>) =>
  environments.map((environment) => environment.checkFailure).find((failure) => failure) ?? null;

export const hasFailedCheck = (component: Pick<ComponentDetails, 'environments'>) =>
  checkFailure(component) !== null;
