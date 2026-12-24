import semver from 'semver';
import { listBranchCommits, listVersionTags } from '../providers/github';
import type { Services } from '../services';
import { type EnvironmentName, getEnvironment } from './components';
import { readToken } from './prepare';

export type Candidate = { ref: string; version: string | null; commit: string; title: string };

const MAX_TAGS = 30;

export async function listCandidates(
  services: Services,
  userId: string,
  componentId: string,
  name: EnvironmentName,
): Promise<Candidate[]> {
  const { component, environment, environments } = await getEnvironment(
    services,
    userId,
    componentId,
    name,
  );
  const token = await readToken(services, component);
  const tags = (await listVersionTags(token, component.repository)).sort((one, other) =>
    semver.rcompare(one.name, other.name),
  );
  if (environment.workflowAccepts === 'tag') {
    return tags
      .slice(0, MAX_TAGS)
      .map(({ name: version, commit }) => ({ ref: version, version, commit, title: '' }));
  }
  const branch = environment.branch ?? environments.find((other) => other.name === 'pro')?.branch;
  if (!branch) return [];
  const commits = await listBranchCommits(token, component.repository, branch);
  return commits.map(({ commit, title }) => {
    const version = tags.find((tag) => tag.commit === commit)?.name ?? null;
    return { ref: version ?? commit, version, commit, title };
  });
}
