import { repositoryToken } from '../../connections/access';
import { findNpmKey } from '../../connections/npm-keys';
import type { Stage } from '../../domain/stages';
import { Problem } from '../../http/problem';
import { createTag, deleteSecret, readSecretsKey, saveSecret } from '../../providers/github-setup';
import { isPublished } from '../../providers/npm';
import { seal } from '../../security/sealed-box';
import { PUBLISH_STEPS, PUBLISH_WORKFLOW, STAGE_KEY } from '../../templates/catalog/npm';
import { resolveCommit } from '../github';
import { releaseStage } from '../publication';
import { actionsDriver } from './actions';
import type { Driver, Launch, Progress, Task } from './driver';

const REJECTED_PUBLISHER =
  /npm error code (ENEEDAUTH|E401|E404)\b|npm error .*OIDC permission denied/;
const REJECTED_KEY = /npm error code (ENEEDAUTH|E401|E404)\b|npm error .*with these credentials/;

export const npmDriver: Driver = {
  async launch(task) {
    return withKey(task, async () => {
      await ensureTag(task);
      return actionsDriver.launch({
        ...task,
        environment: {
          ...task.environment,
          workflow: PUBLISH_WORKFLOW,
          workflowInput: 'tag',
          workflowAccepts: 'tag',
        },
        operation: { ...task.operation, version: task.operation.targetId },
      });
    });
  },

  async retry(task, previous) {
    return withKey(task, () => actionsDriver.retry?.(task, previous) ?? npmDriver.launch(task));
  },

  async follow(task) {
    const { operation } = task;
    const release = releaseStage(operation.stages);
    if (!release) throw new Problem('notSupported', { reason: 'project' });
    if (release.status === 'running') return followRelease(task, operation.stages);

    const run = await actionsDriver.follow(task);
    if (run.outcome !== 'running' && isFirst(task)) await returnKey(task).catch(console.error);
    const jobs = withoutRelease(run.stages);
    if (run.outcome === 'succeeded') {
      const startedAt = task.services.now().toISOString();
      const progress = await followRelease(task, [
        ...jobs,
        { ...release, status: 'running', startedAt },
      ]);
      return { ...progress, url: run.url ?? null };
    }
    const failure =
      run.outcome === 'failed' ? await explainFailure(task, { ...run, stages: jobs }) : undefined;
    return { ...run, stages: [...jobs, release], ...(failure && { failure }) };
  },

  log: (task, stageId) =>
    actionsDriver.log(withStages(task, withoutRelease(task.operation.stages)), stageId),

  cancel: (task) => actionsDriver.cancel(task),
};

const isFirst = ({ operation }: Task) => operation.replacedVersion === null;

/** What does not get to start will not be followed, so the key comes back here. */
async function withKey(task: Task, start: () => Promise<Launch>) {
  if (!isFirst(task)) return start();
  try {
    await lendKey(task);
    return await start();
  } catch (error) {
    await returnKey(task).catch(console.error);
    throw error;
  }
}

async function lendKey({ services, component }: Task) {
  const { userId, connectionId, repository } = component;
  const key = await findNpmKey(services, userId, connectionId ?? '');
  if (!key) return;
  const token = await repositoryToken(services, userId, repository, { secrets: 'write' });
  const { keyId, key: publicKey } = await readSecretsKey(token, repository);
  await saveSecret(token, repository, {
    name: STAGE_KEY,
    keyId,
    encryptedValue: seal(key, publicKey),
  });
}

async function returnKey({ services, component: { userId, repository } }: Task) {
  const token = await repositoryToken(services, userId, repository, { secrets: 'write' });
  await deleteSecret(token, repository, STAGE_KEY);
}

const withoutRelease = (stages: Stage[]) =>
  stages.filter((stage) => stage !== releaseStage(stages));

const withStages = (task: Task, stages: Stage[]): Task => ({
  ...task,
  operation: { ...task.operation, stages },
});

/** Only the public registry tells that a version is out: npm does not say if it was rejected. */
async function followRelease(
  { component, operation, services }: Task,
  stages: Stage[],
): Promise<Progress> {
  const published = await isPublished(component.externalId ?? '', operation.version ?? '');
  if (!published) return { outcome: 'running', stages };
  const finishedAt = services.now().toISOString();
  return {
    outcome: 'succeeded',
    stages: stages.map((stage) =>
      stage.status === 'running' ? { ...stage, status: 'succeeded', finishedAt } : stage,
    ),
  };
}

async function ensureTag({ services, component, operation }: Task) {
  const { userId, repository } = component;
  const { commit, targetId: tag } = operation;
  if (!tag) throw new Problem('notSupported', { reason: 'project' });
  const token = await repositoryToken(services, userId, repository, {
    actions: 'read',
    contents: 'write',
    workflows: 'write',
  });
  const existing = await resolveCommit(token, repository, `tags/${tag}`);
  if (!existing) return createTag(token, repository, tag, commit);
  if (existing.sha !== commit) throw new Problem('providerRejected', { reason: 'version' });
}

async function explainFailure(task: Task, { stages }: Progress) {
  const failed = stages.find(({ status }) => status === 'failed');
  const step = failed?.steps.find(({ status }) => status === 'failed');
  if (!failed || !step || !PUBLISH_STEPS.includes(step.name)) return undefined;
  const lines = await actionsDriver.log(withStages(task, stages), failed.id).catch(() => null);
  const [rejection, failure] = isFirst(task)
    ? [REJECTED_KEY, 'npmKey']
    : [REJECTED_PUBLISHER, 'publisher'];
  return lines?.some(({ text }) => rejection.test(text)) ? failure : undefined;
}
