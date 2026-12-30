import type { ContentfulStatusCode } from 'hono/utils/http-status';

const statuses = {
  invalidRequest: 400,
  invalidCredentials: 401,
  invalidCode: 401,
  passkeyRejected: 401,
  signedOut: 401,
  accountSuspended: 403,
  confirmationRequired: 403,
  forbidden: 403,
  notFound: 404,
  alreadyDone: 409,
  appOutdated: 409,
  authorizationExpired: 409,
  accessRequestExpired: 410,
  checksFailed: 409,
  connectionInUse: 409,
  deploymentInProgress: 409,
  emailNotVerified: 409,
  emailTaken: 409,
  integrationNotConfigured: 409,
  mailNotConfigured: 409,
  nameTaken: 409,
  numberMismatch: 409,
  repositoryNotReady: 409,
  serverTaken: 409,
  repositoryChanged: 409,
  notSupported: 409,
  usernameTaken: 409,
  tooManyAttempts: 429,
  mailRejected: 502,
  providerRejected: 502,
} as const satisfies Record<string, ContentfulStatusCode>;

export type ProblemCode = keyof typeof statuses;

export class Problem extends Error {
  constructor(
    readonly code: ProblemCode,
    readonly details: { attemptsLeft?: number; retryAfterSeconds?: number; reason?: string } = {},
  ) {
    super(code);
  }

  get status() {
    return statuses[this.code];
  }
}
