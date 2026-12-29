import type { OperationStatus, OperationSummary } from '../deploy/deployment';
import type { StateBadge } from '../projects/project-details';

export type Publication = {
  packageName: string;
  repository: string;
  workflow: string;
  command: 'npm publish' | 'npm stage publish';
};

export type LastPublication = {
  id: string;
  version: string | null;
  status: OperationStatus;
  stage: string | null;
};

const APPROVAL = 'npmApproval';
const RELEASE = 'npmRelease';

export const isApproval = (stage: { id: string }) => stage.id === APPROVAL;
export const happensInNpm = ({ id }: { id: string }) => id === APPROVAL || id === RELEASE;

export const awaitsApproval = ({ status, stages }: Pick<OperationSummary, 'status' | 'stages'>) =>
  status === 'running' && stages.some((stage) => isApproval(stage) && stage.status === 'running');

/** A failure stops mattering when the repository moves on to another version. */
export function publicationBadge(
  publication: LastPublication | null,
  available: string,
): StateBadge | undefined {
  if (publication?.status === 'running') {
    return publication.stage === APPROVAL
      ? { kind: 'wait', label: 'Por aprobar' }
      : { kind: 'run', label: 'Publicando' };
  }
  return publication?.status === 'failed' && publication.version === available
    ? { kind: 'bad', label: 'Fallo' }
    : undefined;
}

export const accountOf = (packageName: string) => packageName.split('/')[0]?.slice(1) ?? '';

export const packageUrl = (name: string) => `https://www.npmjs.com/package/${name}`;
