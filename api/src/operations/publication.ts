import semver from 'semver';
import { z } from 'zod';
import { describeNpmKey } from '../connections/npm-keys';
import { planStages, type Stage } from '../domain/stages';
import { Problem } from '../http/problem';
import { readPackage } from '../providers/github';
import { readState } from '../providers/github-setup';
import { isPublished, readLatest } from '../providers/npm';
import type { Services } from '../services';
import {
  npmTemplate,
  PUBLISH_WORKFLOW,
  publishesDirectly,
  publishesNewPackages,
} from '../templates/catalog/npm';
import { findDeployments } from '../templates/existing';
import { installedVersion } from '../templates/proposal';
import { WORKFLOWS_DIRECTORY } from '../templates/workflow';
import { type Check, passedIf, readToken, unknownState } from './checks';
import type { Component } from './drivers/driver';
import { type ChecksState, commitChecks, resolveCommit } from './github';

export type Publication = {
  packageName: string;
  repository: string;
  workflow: string;
  command: 'npm publish' | 'npm stage publish';
};

const APPROVAL_STAGE = 'npmApproval';
const RELEASE_STAGE = 'npmRelease';

/** The last stage of a publication happens in npm, after the workflow has ended. */
export const releaseStages = ({ command }: Pick<Publication, 'command'>) =>
  planStages([command === 'npm publish' ? RELEASE_STAGE : APPROVAL_STAGE]);

export const releaseStage = (stages: Stage[]) =>
  stages.find(({ id }) => id === APPROVAL_STAGE || id === RELEASE_STAGE);

export const waitsForNpm = ({ stages }: { stages: Stage[] }) =>
  releaseStage(stages)?.status === 'running';

/** The workflow has ended, and somebody has to accept the version in npm. */
export const needsPerson = ({ status, stages }: { status: string; stages: Stage[] }) =>
  status === 'running' &&
  stages.some((stage) => stage.id === APPROVAL_STAGE && stage.status === 'running');

const manifest = z.object({ name: z.string(), version: z.string() });

export async function planPublication(
  services: Services,
  component: Component,
  publishedVersion: string | null,
  requested: string | undefined,
) {
  const { repository, externalId: packageName } = component;
  if (!packageName) throw new Problem('notSupported', { reason: 'project' });
  const token = await readToken(services, component);
  const state = await readState(token, repository, ['package.json']);
  if (!state) throw new Problem('notFound');
  const { files } = state.snapshot;
  const workflow = findWorkflow(files);
  if (!workflow) throw new Problem('notSupported', { reason: 'workflow' });

  const current = readManifest(files['package.json']);
  if (current?.name !== packageName) throw new Problem('notSupported', { reason: 'package' });
  const version = semver.valid(requested ?? current.version);
  if (!version) throw new Problem('notFound');

  const tag = `v${version}`;
  const tagged = await resolveCommit(token, repository, `tags/${tag}`);
  if (!tagged && version !== semver.valid(current.version)) throw new Problem('notFound');
  const commit = tagged ?? (await resolveCommit(token, repository, state.commit));
  if (!commit) throw new Problem('notFound');

  const latest = await readLatest(packageName).catch(noRelease);
  const namesake = publishedVersion === null && latest && latest.repository !== repository;
  const isFirst = (latest === null && publishedVersion === null) || Boolean(namesake);
  const common: Promise<Check>[] = [
    commitChecks(token, repository, commit.sha, [PUBLISH_WORKFLOW])
      .catch(unknownState)
      .then((status) => ({ name: 'ci' as const, status, blocking: status !== 'none' })),
    versionState(token, component, tagged?.sha ?? null, version).then((status) => ({
      name: 'version' as const,
      status,
      blocking: true,
    })),
  ];
  const later = (): (Check | Promise<Check>)[] => [
    unpublishedState(packageName, version, latest).then((status) => ({
      name: 'unpublished' as const,
      status,
      blocking: true,
    })),
    workflowState(files).then((status) => ({
      name: 'workflow' as const,
      status,
      blocking: false,
    })),
    {
      name: 'publisher',
      status: latest ? (latest.trusted ? 'passed' : 'none') : 'unknown',
      blocking: false,
    },
  ];
  const first = (): (Check | Promise<Check>)[] => [
    { name: 'packageName', status: passedIf(!namesake), blocking: true },
    {
      name: 'workflow',
      status: publishesNewPackages(workflow) ? 'passed' : 'none',
      blocking: true,
    },
    keyState(services, component).then((status) => ({ name: 'npmKey', status, blocking: true })),
  ];
  const checks = await Promise.all([...common, ...(isFirst ? first() : later())]);
  const publication: Publication = {
    packageName,
    repository: state.snapshot.fullName,
    workflow: PUBLISH_WORKFLOW,
    command: !isFirst && publishesDirectly(workflow) ? 'npm publish' : 'npm stage publish',
  };
  return {
    candidate: { commit: commit.sha, version, number: null, title: commit.title, targetId: tag },
    checks,
    publication,
  };
}

function findWorkflow(files: Record<string, string>) {
  const content = files[`${WORKFLOWS_DIRECTORY}/${PUBLISH_WORKFLOW}`];
  if (content === undefined) return null;
  const [found] = findDeployments({ [`${WORKFLOWS_DIRECTORY}/${PUBLISH_WORKFLOW}`]: content });
  return found?.input === 'tag' ? content : null;
}

function readManifest(content = '') {
  try {
    return manifest.safeParse(JSON.parse(content)).data;
  } catch {
    return undefined;
  }
}

async function versionState(
  token: string,
  { repository, externalId }: Component,
  taggedCommit: string | null,
  version: string,
): Promise<ChecksState> {
  if (!taggedCommit) return 'passed';
  return readPackage(token, repository, '', taggedCommit).then(
    (file) => passedIf(file?.name === externalId && file?.version === version),
    unknownState,
  );
}

async function unpublishedState(
  packageName: string,
  version: string,
  latest: { version: string } | null | undefined,
): Promise<ChecksState> {
  if (latest === undefined) return 'unknown';
  if (latest && !semver.prerelease(version) && semver.lte(version, latest.version)) return 'failed';
  return isPublished(packageName, version).then((published) => passedIf(!published), unknownState);
}

async function keyState(
  services: Services,
  { userId, connectionId }: Component,
): Promise<ChecksState> {
  const key = await describeNpmKey(services, userId, connectionId ?? '');
  if (!key) return 'none';
  return key.accepted === null ? 'unknown' : passedIf(key.accepted);
}

async function workflowState(files: Record<string, string>): Promise<ChecksState> {
  const installed = await installedVersion(npmTemplate, files);
  return installed !== null && installed < npmTemplate.version ? 'none' : 'passed';
}

/** Null when the package has no release, undefined when npm could not tell. */
function noRelease(error: unknown) {
  if (!(error instanceof Problem)) throw error;
  return error.code === 'notFound' ? null : undefined;
}
