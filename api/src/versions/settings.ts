import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { repositoryToken } from '../connections/access';
import { versionSettings } from '../db/schema';
import { Problem } from '../http/problem';
import { getComponent } from '../operations/components';
import type { Component } from '../operations/drivers/driver';
import { listBranches, readRepository } from '../providers/github';
import type { Services } from '../services';
import { listManifests, readVersionState } from './repository';
import { startsWithTag } from './tag-workflows';

const MANIFEST = 'package.json';
/** The tag is only created, and what it holds is deployed apart. */
export const NO_WORKFLOW = 'none';
const sourceNames = ['develop', 'dev', 'development'];
const targetNames = ['main', 'master'];

const branch = z.string().trim().min(1).max(250);
export const settingsChanges = z.object({
  source: branch,
  target: branch,
  align: z.array(branch).max(10),
  manifest: z.string().regex(/^([\w@.-]+\/)*package\.json$/),
  workflow: z.union([z.literal(NO_WORKFLOW), z.string().regex(/^[\w.-]+\.ya?ml$/)]),
  changelog: z.boolean().default(true),
});
export type VersionSettings = z.infer<typeof settingsChanges>;

export const deploysWithTag = ({ workflow }: Pick<VersionSettings, 'workflow'>) =>
  workflow !== NO_WORKFLOW;

export async function findSettings(
  { database }: Services,
  userId: string,
  componentId: string,
): Promise<VersionSettings | null> {
  const [found] = await database
    .select()
    .from(versionSettings)
    .where(and(eq(versionSettings.userId, userId), eq(versionSettings.componentId, componentId)));
  if (!found) return null;
  const { source, target, align, manifest, workflow, changelog } = found;
  return { source, target, align, manifest, workflow, changelog };
}

export async function getVersioned(services: Services, userId: string, componentId: string) {
  const found = await getComponent(services, userId, componentId);
  requireWorkflows(found.component);
  return found;
}

function requireWorkflows({ target }: Component) {
  if (target !== 'server' && target !== 'mobile') {
    throw new Problem('notSupported', { reason: 'target' });
  }
}

export async function describeSettings(services: Services, userId: string, componentId: string) {
  const { component, environments } = await getVersioned(services, userId, componentId);
  const { repository } = component;
  const settings = await findSettings(services, userId, componentId);
  const token = await repositoryToken(services, userId, repository, { contents: 'read' });
  const [{ defaultBranch }, branches] = await Promise.all([
    readRepository(token, repository),
    listBranches(token, repository),
  ]);
  const branchOf = (name: 'pre' | 'pro') =>
    environments.find((environment) => environment.name === name)?.branch ?? undefined;
  const exists = (name: string | undefined) => name !== undefined && branches.includes(name);
  const source = sourceNames.find(exists);
  // Some repositories have develop as their default branch, which is not where versions are published.
  const target =
    [branchOf('pro'), ...targetNames].find((name) => name !== source && exists(name)) ??
    defaultBranch;
  const staging = branchOf('pre');

  const proposed = source ?? target;
  const from = settings && exists(settings.source) ? settings.source : proposed;
  const [state, manifests] = await Promise.all([
    readVersionState(token, repository, { source: from, branches: [], manifest: MANIFEST }),
    listManifests(token, repository, from),
  ]);
  const workflows = Object.entries(state.workflows).flatMap(([file, content]) =>
    startsWithTag(content, 'v1.0.0') ? [file] : [],
  );
  const pro = environments.find(({ name }) => name === 'pro')?.workflow;
  return {
    settings: settings ?? {
      source: proposed,
      target,
      align: [...new Set([proposed, ...(staging && exists(staging) ? [staging] : [])])].filter(
        (name) => name !== target,
      ),
      manifest: manifests[0] ?? MANIFEST,
      workflow: workflows.find((file) => file === pro) ?? workflows[0] ?? '',
      changelog: true,
    },
    saved: settings !== null,
    branches,
    manifests,
    workflows,
  };
}

export async function saveSettings(
  services: Services,
  userId: string,
  componentId: string,
  { align, ...changes }: VersionSettings,
) {
  const { component } = await getVersioned(services, userId, componentId);
  const values = {
    ...changes,
    align: [...new Set(align)].filter((name) => name !== changes.target),
  };
  await services.database
    .insert(versionSettings)
    .values({ userId, componentId, ...values })
    .onConflictDoUpdate({
      target: [versionSettings.userId, versionSettings.componentId],
      set: values,
    });
  return component;
}
