import semver from 'semver';

export type CommitComparison = {
  status: 'identical' | 'ahead' | 'behind' | 'diverged';
  aheadBy: number;
};

export type DeploymentState =
  | { kind: 'unknown' }
  | { kind: 'neverDeployed' }
  | { kind: 'upToDate' }
  | { kind: 'pending'; commits: number }
  | { kind: 'newerThanBranch' }
  | { kind: 'diverged'; commits: number };

export function deploymentState(
  deployedCommit: string | null,
  comparison: CommitComparison | null,
): DeploymentState {
  if (!deployedCommit) return { kind: 'neverDeployed' };
  if (!comparison) return { kind: 'unknown' };
  switch (comparison.status) {
    case 'identical':
      return { kind: 'upToDate' };
    case 'ahead':
      return { kind: 'pending', commits: comparison.aheadBy };
    case 'behind':
      return { kind: 'newerThanBranch' };
    case 'diverged':
      return { kind: 'diverged', commits: comparison.aheadBy };
  }
}

export type PackageVersions = {
  repository: string | null;
  published: string | null;
  commitsSincePublished: number | null;
};

export type PublicationState =
  | { kind: 'unknown' }
  | { kind: 'neverPublished' }
  | { kind: 'upToDate' }
  | { kind: 'readyToPublish'; version: string }
  | { kind: 'needsNewVersion'; commits: number }
  | { kind: 'newerThanRepository'; version: string };

export function publicationState(versions: PackageVersions): PublicationState {
  const repository = semver.valid(versions.repository);
  if (!repository) return { kind: 'unknown' };
  if (versions.published === null) return { kind: 'neverPublished' };
  const published = semver.valid(versions.published);
  if (!published) return { kind: 'unknown' };
  if (semver.gt(repository, published)) return { kind: 'readyToPublish', version: repository };
  if (semver.lt(repository, published)) return { kind: 'newerThanRepository', version: published };
  if (versions.commitsSincePublished === null) return { kind: 'unknown' };
  if (versions.commitsSincePublished === 0) return { kind: 'upToDate' };
  return { kind: 'needsNewVersion', commits: versions.commitsSincePublished };
}

export type EnvironmentSnapshot = {
  deployedAt: Date | null;
  deployedCommit: string | null;
  deployedVersion: string | null;
  availableVersion: string | null;
  comparison: CommitComparison['status'] | null;
  pendingCommits: number | null;
  lastStatus: 'running' | 'succeeded' | 'failed' | 'cancelled' | null;
  checkFailure: string | null;
};

export type ComponentState =
  DeploymentState | PublicationState | { kind: 'running' } | { kind: 'failed' };

export function environmentState(environment: EnvironmentSnapshot): DeploymentState {
  const { deployedAt, deployedCommit, comparison, pendingCommits } = environment;
  if (deployedAt && !deployedCommit) return { kind: 'unknown' };
  return deploymentState(
    deployedCommit,
    comparison && { status: comparison, aheadBy: pendingCommits ?? 0 },
  );
}

export function componentState(
  target: string,
  environments: (EnvironmentSnapshot & { name: 'pre' | 'pro' })[],
): ComponentState {
  const production = environments.find(({ name }) => name === 'pro') ?? environments[0];
  if (!production || environments.some(({ checkFailure }) => checkFailure)) {
    return { kind: 'unknown' };
  }
  if (target === 'npm') {
    return publicationState({
      repository: production.availableVersion,
      published: production.deployedVersion,
      commitsSincePublished: production.pendingCommits,
    });
  }
  const statuses = environments.map(({ lastStatus }) => lastStatus);
  if (statuses.includes('running')) return { kind: 'running' };
  if (statuses.includes('failed')) return { kind: 'failed' };
  return environmentState(production);
}
