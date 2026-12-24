import semver from 'semver';
import type { deploymentStatuses } from '../db/schema';
import { firstLine, listRuns } from '../providers/github';
import { listDeploys } from '../providers/render';
import { listDeployments, readProject } from '../providers/vercel';
import type { DeploymentRecord } from './deployments';

type Status = (typeof deploymentStatuses)[number];
type Environment = { name: 'pre' | 'pro'; branch: string | null; workflow: string | null };

export type Observation = {
  records: DeploymentRecord[];
  currentId?: string | null;
  url?: string | null;
};

export async function observeWorkflows(
  token: string,
  repository: string,
  environments: Environment[],
): Promise<Map<Environment['name'], Observation>> {
  const found = new Map<Environment['name'], Observation>();
  const files = new Set(environments.flatMap(({ workflow }) => workflow ?? []));
  for (const file of files) {
    const runs = await listRuns(token, repository, file);
    const users = environments.filter(({ workflow }) => workflow === file);
    for (const { name, branch } of users) {
      const own = runs.filter(
        ({ head_branch }) =>
          users.length === 1 || head_branch === branch || (name === 'pro' && isTag(head_branch)),
      );
      found.set(name, {
        records: own.map((run) => {
          const version = isTag(run.head_branch) ? run.head_branch : null;
          const knowsCommit = version !== null || run.event !== 'workflow_dispatch';
          return {
            externalId: String(run.id),
            version,
            commit: knowsCommit ? run.head_sha : null,
            branch: version ? null : run.head_branch,
            title: firstLine(run.display_title),
            status: runStatus(run.status, run.conclusion),
            url: run.html_url,
            createdAt: new Date(run.created_at),
          };
        }),
      });
    }
  }
  return found;
}

export async function observeVercel(
  { token, teamId }: { token: string; teamId: string | null },
  projectId: string,
  environments: Environment[],
): Promise<Map<Environment['name'], Observation>> {
  const [project, deployments] = await Promise.all([
    readProject(token, teamId, projectId),
    listDeployments(token, teamId, projectId),
  ]);
  return new Map(
    environments.map(({ name, branch }): [Environment['name'], Observation] => {
      const records = deployments.flatMap(({ uid, url, created, state, target, meta }) => {
        const ref = text(meta?.['githubCommitRef']);
        const isProduction = target === 'production';
        if (isProduction !== (name === 'pro')) return [];
        if (!isProduction && branch && ref !== branch) return [];
        const record: DeploymentRecord = {
          externalId: uid,
          version: null,
          commit: text(meta?.['githubCommitSha']),
          branch: ref,
          title: firstLine(text(meta?.['githubCommitMessage']) ?? ''),
          status: vercelStatus(state),
          url: url && `https://${url}`,
          createdAt: new Date(created),
        };
        return [record];
      });
      if (name === 'pre') return [name, { records }];
      const { production } = project;
      const url = production?.domain ? `https://${production.domain}` : null;
      return [name, { records, currentId: production?.id ?? null, url }];
    }),
  );
}

export async function observeRender(token: string, serviceId: string): Promise<Observation> {
  const deploys = await listDeploys(token, serviceId);
  return {
    currentId: deploys.find(({ status }) => status === 'live')?.id ?? null,
    records: deploys.map(({ id, status, createdAt, commit }) => ({
      externalId: id,
      version: null,
      commit: commit?.id ?? null,
      branch: null,
      title: firstLine(commit?.message ?? ''),
      status: renderStatus(status),
      url: null,
      createdAt: new Date(createdAt),
    })),
  };
}

const isTag = (reference: string | null) => semver.valid(reference) !== null;

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

function runStatus(status: string | null, conclusion: string | null): Status {
  if (status !== 'completed') return 'running';
  if (conclusion === 'success') return 'succeeded';
  const stopped = ['cancelled', 'skipped', 'neutral', 'stale'];
  return stopped.includes(conclusion ?? '') ? 'cancelled' : 'failed';
}

function vercelStatus(state: string): Status {
  if (state === 'READY') return 'succeeded';
  if (state === 'ERROR' || state === 'BLOCKED') return 'failed';
  return state === 'CANCELED' ? 'cancelled' : 'running';
}

function renderStatus(status: string): Status {
  if (status === 'live' || status === 'deactivated') return 'succeeded';
  if (status.endsWith('_failed')) return 'failed';
  return status === 'canceled' ? 'cancelled' : 'running';
}
