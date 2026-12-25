import { Injectable, InjectionToken, inject } from '@angular/core';

export type ProblemCode =
  | 'accessRequestExpired'
  | 'accountSuspended'
  | 'alreadyDone'
  | 'authorizationExpired'
  | 'checksFailed'
  | 'confirmationRequired'
  | 'connectionInUse'
  | 'deploymentInProgress'
  | 'emailNotVerified'
  | 'emailTaken'
  | 'forbidden'
  | 'integrationNotConfigured'
  | 'invalidCode'
  | 'invalidCredentials'
  | 'invalidRequest'
  | 'mailNotConfigured'
  | 'mailRejected'
  | 'nameTaken'
  | 'notFound'
  | 'notSupported'
  | 'numberMismatch'
  | 'offline'
  | 'passkeyDismissed'
  | 'passkeyRejected'
  | 'passkeyRepeated'
  | 'providerRejected'
  | 'repositoryChanged'
  | 'repositoryNotReady'
  | 'signedOut'
  | 'tooManyAttempts'
  | 'unexpected'
  | 'usernameTaken';

export class ApiProblem extends Error {
  constructor(
    readonly code: ProblemCode,
    readonly details: { attemptsLeft?: number; retryAfterSeconds?: number; reason?: string } = {},
  ) {
    super(code);
  }
}

export const REQUEST_TIMEOUT = new InjectionToken('REQUEST_TIMEOUT', { factory: () => 20_000 });

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly timeout = inject(REQUEST_TIMEOUT);

  get<Result>(path: string) {
    return this.send<Result>('GET', path);
  }

  post<Result = void>(path: string, body?: unknown) {
    return this.send<Result>('POST', path, body);
  }

  put<Result = void>(path: string, body: unknown) {
    return this.send<Result>('PUT', path, body);
  }

  delete(path: string) {
    return this.send<void>('DELETE', path);
  }

  private async send<Result>(method: string, path: string, body?: unknown): Promise<Result> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(`/api${path}`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? null : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeout),
      });
      text = await response.text();
    } catch {
      throw new ApiProblem('offline');
    }
    const result = parse(text);
    if (response.ok) return result as Result;
    const { code = 'unexpected', ...details } = (result ?? {}) as { code?: ProblemCode };
    throw new ApiProblem(code, details);
  }
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}
