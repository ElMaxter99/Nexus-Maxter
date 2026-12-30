import { computed, Injectable, InjectionToken, inject, signal } from '@angular/core';
import { Connection } from './connection';
import { Copies, isCopied } from './copies';
import { version } from './version';

export type ProblemCode =
  | 'accessRequestExpired'
  | 'accountSuspended'
  | 'alreadyDone'
  | 'appOutdated'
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
  | 'passkeyMissing'
  | 'passkeyRejected'
  | 'passkeyRepeated'
  | 'passkeyUnable'
  | 'providerRejected'
  | 'repositoryChanged'
  | 'repositoryNotReady'
  | 'signedOut'
  | 'tooManyAttempts'
  | 'unexpected'
  | 'serverTaken'
  | 'usernameTaken';

export class ApiProblem extends Error {
  constructor(
    readonly code: ProblemCode,
    readonly details: { attemptsLeft?: number; retryAfterSeconds?: number; reason?: string } = {},
  ) {
    super(code);
  }
}

export type Identity =
  { method: 'app' | 'email' | 'recovery'; code: string } | { method: 'passkey'; answer: object };
type Options = { identity?: Identity | undefined; timeout?: number };

export const REQUEST_TIMEOUT = new InjectionToken('REQUEST_TIMEOUT', { factory: () => 20_000 });

/** Browsers refuse to finish by themselves, once the page is closed, anything over 64 KB. */
const LONGEST_KEPT = 32_000;

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly timeout = inject(REQUEST_TIMEOUT);
  private readonly connection = inject(Connection);
  private readonly copies = inject(Copies);
  private readonly writes = signal(0);
  private readonly answeredBy = signal({ version });
  /** The version of Nexus behind the latest answer. */
  readonly server = this.answeredBy.asReadonly();
  readonly writing = computed(() => this.writes() > 0);
  private readonly held = signal<(() => void)[]>([]);
  /** Nexus has refused a change because this page is older. It fails once it is released. */
  readonly outdated = computed(() => this.held().length > 0);

  async get<Result>(path: string): Promise<Result> {
    const owner = this.copies.owner();
    if (!this.connection.away()) {
      try {
        const result = await this.send<Result>('GET', path);
        this.copies.save(path, result, owner);
        return result;
      } catch (error) {
        if (!this.connection.away() || !isUnreachable(error)) throw error;
      }
    }
    const copy = isCopied(path) && owner === this.copies.owner() && this.copies.find(path);
    if (!copy) throw new ApiProblem('offline');
    this.connection.showCopy(copy.savedAt);
    return copy.value as Result;
  }

  /** Asks Nexus even when it did not answer before. */
  probe<Result>(path: string, timeout = this.timeout) {
    return this.send<Result>('GET', path, undefined, { timeout });
  }

  post<Result = void>(path: string, body?: unknown, options?: Options) {
    return this.write<Result>('POST', path, body, options);
  }

  put<Result = void>(path: string, body: unknown) {
    return this.write<Result>('PUT', path, body);
  }

  delete(path: string, options?: Options) {
    return this.write<void>('DELETE', path, undefined, options);
  }

  private async write<Result>(method: string, path: string, body?: unknown, options?: Options) {
    this.writes.update((count) => count + 1);
    try {
      return await this.send<Result>(method, path, body, options);
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'appOutdated') await this.hold();
      throw error;
    } finally {
      this.writes.update((count) => count - 1);
    }
  }

  releaseOutdated() {
    const held = this.held();
    this.held.set([]);
    for (const release of held) release();
  }

  private hold() {
    return new Promise<void>((resolve) => {
      this.held.update((held) => [...held, resolve]);
    });
  }

  private async send<Result>(
    method: string,
    path: string,
    body?: unknown,
    { identity, timeout = this.timeout }: Options = {},
  ): Promise<Result> {
    const content = body === undefined ? null : JSON.stringify(body);
    let response: Response;
    let text: string;
    try {
      response = await fetch(`/api${path}`, {
        method,
        headers: {
          'ngsw-bypass': 'true',
          ...(method !== 'GET' && { 'X-Nexus-App': version }),
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
          ...(identity && { 'X-Identity': JSON.stringify(identity) }),
        },
        body: content,
        keepalive: method !== 'GET' && (content?.length ?? 0) < LONGEST_KEPT,
        signal: AbortSignal.timeout(timeout),
      });
      text = await response.text();
    } catch (error) {
      if ((error as Error).name === 'TimeoutError') this.connection.doubt();
      else this.connection.lose();
      throw new ApiProblem('offline');
    }
    const result = parse(text);
    const { code, ...details } = (result ?? {}) as { code?: ProblemCode };
    if (!code && isGatewayFailure(response.status)) {
      this.connection.lose();
      throw new ApiProblem('offline');
    }
    this.connection.answered();
    const answeredBy = response.headers.get('X-Nexus-Version');
    if (answeredBy) this.answeredBy.set({ version: answeredBy });
    if (response.ok) return result as Result;
    throw new ApiProblem(code ?? 'unexpected', details);
  }
}

const isUnreachable = (error: unknown) => error instanceof ApiProblem && error.code === 'offline';

/** The host answers these by itself when Nexus does not. */
const isGatewayFailure = (status: number) =>
  (status >= 502 && status <= 504) || (status >= 520 && status <= 530);

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}
