import type { Blocker, DeploymentFacts } from '../domain/rules';
import { Problem, type ProblemCode } from '../http/problem';
import type { CheckName } from '../operations/checks';
import { activeOperation, findOperation, startDeployment } from '../operations/operations';
import type { Plan } from '../operations/prepare';
import { retiredCommits } from '../operations/retired';
import type { Services } from '../services';
import type { DeploymentGateway, Outcome } from './runner';

const permanent: Partial<Record<ProblemCode, Blocker>> = {
  notFound: 'versionUnavailable',
  notSupported: 'notSupported',
};

export const deploymentGateway: DeploymentGateway = {
  findStarted: findOperation,

  async start(services, { expectedCommit, ...request }, judge) {
    let refusal: Outcome | undefined;
    try {
      const { operationId } = await startDeployment(services, {
        ...request,
        trigger: 'schedule',
        async review(plan) {
          const verdict = await judge(await readFacts(services, plan, expectedCommit));
          if (verdict.kind !== 'allowed') refusal = verdict;
          else if (lacksVariables(plan)) refusal = { kind: 'blocked', blockers: ['notSupported'] };
          return !refusal;
        },
      });
      return { kind: 'started', deploymentId: operationId };
    } catch (error) {
      if (refusal) return refusal;
      if (!(error instanceof Problem)) throw error;
      if (error.code === 'deploymentInProgress') {
        return { kind: 'waiting', blockers: ['deploymentInProgress'] };
      }
      const blocker = permanent[error.code];
      if (!blocker) throw error;
      return { kind: 'blocked', blockers: [blocker] };
    }
  },
};

const lacksVariables = ({ checks }: Plan) => checks.some(({ name }) => name === 'configuration');

async function readFacts(
  services: Services,
  { component, environment, candidate, checks }: Plan,
  expectedCommit: string | null,
): Promise<DeploymentFacts> {
  const stateOf = (name: CheckName) => checks.find((check) => check.name === name)?.status;
  const version = stateOf('version');
  const moved = expectedCommit !== null && candidate.commit !== expectedCommit;
  return {
    ci: stateOf('ci') ?? 'none',
    workedInPre: stateOf('workedInPre') !== 'failed',
    inProgress: Boolean(
      await activeOperation(services, component.userId, component.id, environment.name),
    ),
    version:
      moved || version === 'failed' ? 'missing' : version === 'unknown' ? 'unknown' : 'available',
    serverOffline: stateOf('server') === 'failed',
    retired: (await retiredCommits(services, environment)).has(candidate.commit),
  };
}
