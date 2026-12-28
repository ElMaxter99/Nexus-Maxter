import { eq } from 'drizzle-orm';
import { listComponents, listProjects } from '../db/projects';
import { versionSettings } from '../db/schema';
import { componentLabel, versionLabel } from '../domain/names';
import { type EnvironmentName, getEnvironment, listReleases } from '../operations/components';
import type { Component, Environment } from '../operations/drivers/driver';
import { readNumbers, showsNumber } from '../operations/numbers';
import type { Services } from '../services';
import { deploysWithTag } from '../versions/settings';

const MAX_VERSIONS = 20;

export async function listTargets({ database }: Services, userId: string) {
  const [projects, components, settings] = await Promise.all([
    listProjects(database, userId),
    listComponents(database, userId),
    database.select().from(versionSettings).where(eq(versionSettings.userId, userId)),
  ]);
  const tagging = new Map(settings.map((one) => [one.componentId, deploysWithTag(one)]));
  const names = new Map(projects.map(({ id, name }) => [id, name]));
  return components
    .map((component) => ({
      id: component.id,
      name: componentLabel(names.get(component.projectId) ?? '', component.name),
      target: component.target,
      tagDeploys: canCreate(component) ? (tagging.get(component.id) ?? null) : null,
      environments: component.environments
        .filter((environment) => canBeScheduled(component, environment))
        .map((environment) => ({
          name: environment.name,
          branch: environment.workflowAccepts === 'tag' ? null : environment.branch,
          deployed: versionLabel({
            version: environment.deployedVersion,
            commit: environment.deployedCommit,
            number: showsNumber(component, environment) ? environment.deployedNumber : null,
          }),
        })),
    }))
    .filter(({ environments, tagDeploys }) => environments.length > 0 || tagDeploys !== null)
    .sort((one, other) => one.name.localeCompare(other.name, 'es'));
}

export async function listDeployableVersions(
  services: Services,
  userId: string,
  componentId: string,
  name: EnvironmentName,
) {
  const { component, environment, environments } = await getEnvironment(
    services,
    userId,
    componentId,
    name,
  );
  const pre = environments.find((candidate) => candidate.name === 'pre');
  const { availableCommit, availableVersion, deployedCommit } = environment;
  const candidates = [
    ...(availableCommit ? [{ commit: availableCommit, version: availableVersion }] : []),
    ...(await listReleases(services, name === 'pro' && pre ? pre : environment)),
  ];
  const versions = new Map<string, { commit: string; version: string | null }>();
  for (const { commit, version } of candidates) {
    if (commit === deployedCommit) continue;
    if (environment.workflowAccepts === 'tag' && !version) continue;
    if (!versions.has(commit)) versions.set(commit, { commit, version });
  }
  const { ofCommit } = await readNumbers(services, component, name);
  return [...versions.values()]
    .slice(0, MAX_VERSIONS)
    .map((version) => ({ ...version, number: ofCommit(version.commit) }));
}

const canCreate = ({ target, environments }: { target: string; environments: Environment[] }) =>
  (target === 'server' || target === 'mobile') && environments.some(({ name }) => name === 'pro');

export function canBeScheduled({ target }: Pick<Component, 'target'>, environment: Environment) {
  if (target === 'npm') return false;
  if (target === 'render') return environment.name === 'pro';
  if (target === 'vercel') return true;
  return Boolean(environment.workflow && environment.workflowInput);
}
