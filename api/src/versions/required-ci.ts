import { repositoryToken } from '../connections/access';
import type { ComponentTree } from '../db/projects';
import { componentState } from '../domain/pending';
import { planNumbers } from '../domain/version-plan';
import { Problem } from '../http/problem';
import { resolveTag } from '../operations/github';
import { listCommits } from '../providers/github';
import type { Services } from '../services';
import { PUBLISH_WORKFLOW } from '../templates/catalog/npm';
import { summarizeCi } from './ci';
import { deployWorkflows } from './rehearsal';
import { readVersionState } from './repository';
import { findSettings } from './settings';

const permissions = {
  actions: 'read',
  checks: 'read',
  contents: 'read',
  statuses: 'read',
} as const;

/** The CI that has to pass before each component can have its next version. */
export async function describeRequiredCi(services: Services, components: ComponentTree[]) {
  const found = await Promise.all(
    components.map(async (component) => {
      const { id: componentId } = component;
      try {
        const ci =
          component.target === 'npm'
            ? await ofPublication(services, component)
            : await ofVersion(services, component);
        return ci && { componentId, repository: component.repository, ...ci };
      } catch (error) {
        if (!(error instanceof Problem)) throw error;
        return { componentId, status: 'unknown' as const };
      }
    }),
  );
  return found.flatMap((ci) => ci ?? []);
}

async function ofVersion(services: Services, component: ComponentTree) {
  const { id, userId, repository, target, environments } = component;
  if (target !== 'server' && target !== 'mobile') return null;
  const settings = await findSettings(services, userId, id);
  if (!settings || !repository) return null;
  const { source, manifest, workflow } = settings;
  const token = await repositoryToken(services, userId, repository, permissions);
  const { heads, tags, written } = await readVersionState(token, repository, {
    source,
    branches: [],
    manifest,
  });
  const head = heads[source];
  if (!head) return null;
  const deploying = deployWorkflows(environments, workflow);
  const ci = await summarizeCi(token, repository, head, deploying);
  if (!ci) return null;
  if (ci.status !== 'passed') {
    const { latest } = planNumbers(tags, written ?? null);
    const base = latest ?? settings.target;
    const changes = await listCommits(token, repository, base, source);
    if (changes.length === 0) return null;
  }
  return { ...ci, branch: source };
}

async function ofPublication(services: Services, component: ComponentTree) {
  const { userId, repository, environments } = component;
  const state = componentState('npm', environments);
  if (state.kind !== 'readyToPublish' || !repository) return null;
  const head = environments[0]?.availableCommit;
  const token = await repositoryToken(services, userId, repository, permissions);
  const tagged = await resolveTag(token, repository, `v${state.version}`);
  const commit = tagged?.sha ?? head;
  return commit ? summarizeCi(token, repository, commit, [PUBLISH_WORKFLOW]) : null;
}
