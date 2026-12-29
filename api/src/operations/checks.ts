import { repositoryToken } from '../connections/access';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import type { Component } from './drivers/driver';
import type { ChecksState } from './github';

export type CheckName =
  | 'ci'
  | 'version'
  | 'workedInPre'
  | 'server'
  | 'configuration'
  | 'unpublished'
  | 'workflow'
  | 'publisher'
  | 'packageName'
  | 'npmKey';
export type Check = {
  name: CheckName;
  status: ChecksState;
  blocking: boolean;
  /** The variables that the version needs and nobody has published. */
  missing?: string[];
};

export const passedIf = (value: unknown): ChecksState => (value ? 'passed' : 'failed');

export function unknownState(error: unknown): ChecksState {
  if (error instanceof Problem) return 'unknown';
  throw error;
}

export const readToken = (services: Services, { userId, repository }: Component) =>
  repositoryToken(services, userId, repository, {
    actions: 'read',
    checks: 'read',
    contents: 'read',
    pull_requests: 'read',
    statuses: 'read',
  });
