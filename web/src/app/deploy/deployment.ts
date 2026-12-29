import type { Target } from '../ui/target-icon';

export type EnvironmentName = 'pre' | 'pro';

export type ComponentDetails = {
  id: string;
  name: string;
  target: Target;
  repository: string | null;
  environments: {
    name: EnvironmentName;
    url: string | null;
    deployed: { version: string | null; number: number | null; commit: string | null } | null;
    available: { version: string | null; commit: string | null };
  }[];
};

export type Candidate = { ref: string; version: string | null; commit: string; title: string };

export type DeploymentRequest = {
  environment: EnvironmentName;
  ref?: string;
  returnTo?: string;
  rebuild?: boolean;
};

export type CheckName =
  | 'ci'
  | 'version'
  | 'workedInPre'
  | 'server'
  | 'configuration'
  | 'unpublished'
  | 'workflow'
  | 'publisher'
  | 'packageName'
  | 'npmKey';
export type CheckStatus = 'passed' | 'failed' | 'running' | 'none' | 'unknown';
export type Check = {
  name: CheckName;
  status: CheckStatus;
  blocking: boolean;
  missing?: string[];
};

export type Note = { title: string; pullRequest: number | null; commit: string };
export type ReleaseNotes = {
  features: Note[];
  fixes: Note[];
  others: Note[];
  truncated: boolean;
};

export type Plan = {
  kind: 'deploy' | 'rollback';
  candidate: { commit: string; version: string | null; number?: number | null; title: string };
  current: { commit: string | null; version: string | null };
  checks: Check[];
  ready: boolean;
  changes: { direction: 'added' | 'removed'; notes: ReleaseNotes } | null;
};

export type StageStatus = 'waiting' | 'running' | 'succeeded' | 'failed' | 'skipped';
export type Step = {
  name: string;
  status: StageStatus;
  startedAt: string | null;
  finishedAt: string | null;
};
export type Stage = Step & { id: string; steps: Step[] };

export type OperationStatus =
  'waiting' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'rejected';

export type OperationSummary = {
  id: string;
  environment: EnvironmentName;
  kind: 'deploy' | 'rollback';
  status: OperationStatus;
  commit: string;
  version: string | null;
  number?: number | null;
  stages: Stage[];
  createdAt: string;
  finishedAt: string | null;
};

export const isOpen = ({ status }: Pick<OperationSummary, 'status'>) =>
  status === 'running' || status === 'waiting';

export type Operation = OperationSummary & {
  method?: string;
  targetId?: string | null;
  sourceId: string | null;
  externalId: string | null;
  replacedCommit: string | null;
  replacedVersion: string | null;
  replacedNumber?: number | null;
  url: string | null;
  checkedAt: string | null;
  staleReason: string | null;
  failure: string | null;
  component: Pick<ComponentDetails, 'id' | 'name' | 'target' | 'repository'> & {
    packageName: string | null;
  };
  siteUrl: string | null;
  source: { stages: Stage[]; createdAt: string; finishedAt: string | null } | null;
  nextId: string | null;
  needsApproval: boolean;
};

export type Activity = { operations: OperationSummary[]; autoDeployPaused: boolean };

export type Version = {
  externalId: string;
  number: number;
  version: string | null;
  commit: string;
  title: string;
  url: string | null;
  createdAt: string;
  active: boolean;
  expired: boolean;
  returnMethod: 'instant' | 'build' | 'workflow' | null;
  notes: ReleaseNotes | null;
  automatic?: boolean;
  retired?: boolean;
};

export const providers: Record<Target, string> = {
  server: 'GitHub',
  mobile: 'GitHub',
  vercel: 'Vercel',
  render: 'Render',
  npm: 'npm',
};
