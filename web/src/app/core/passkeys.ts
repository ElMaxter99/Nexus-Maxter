import { Injectable, inject } from '@angular/core';
import {
  browserSupportsWebAuthn,
  bufferToBase64URLString,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  WebAuthnError,
} from '@simplewebauthn/browser';
import { Api, ApiProblem } from './api';

export type Passkey = {
  id: string;
  name: string;
  kind: 'phone' | 'computer' | 'key';
  createdAt: string;
  lastUsedAt: string | null;
};

@Injectable({ providedIn: 'root' })
export class Passkeys {
  private readonly api = inject(Api);
  readonly supported = browserSupportsWebAuthn();

  enter() {
    return this.use('/auth/passkey/options', '/auth/passkey/login');
  }

  async create() {
    const optionsJSON = await this.api.post<PublicKeyCredentialCreationOptionsJSON>(
      '/account/passkeys/options',
    );
    const extensions = { ...optionsJSON.extensions, prf: {} };
    const answer = await startRegistration({
      optionsJSON: { ...optionsJSON, extensions },
    }).catch(explain);
    return this.api.post<Passkey>('/account/passkeys', { ...answer, clientExtensionResults: {} });
  }

  stopWaiting() {
    WebAuthnAbortService.cancelCeremony();
  }

  async answer(optionsPath: string) {
    const optionsJSON = await this.api.post<PublicKeyCredentialRequestOptionsJSON>(optionsPath);
    return startAuthentication({ optionsJSON }).catch(explain);
  }

  /** Signs a text with the passkey itself, for whoever has to check it later without Nexus. */
  async sign(text: string) {
    const optionsJSON = await this.api.post<PublicKeyCredentialRequestOptionsJSON>(
      '/account/confirmation/passkey/options',
    );
    if (!optionsJSON.allowCredentials?.length) throw new ApiProblem('passkeyMissing');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    const challenge = bufferToBase64URLString(digest);
    return startAuthentication({ optionsJSON: { ...optionsJSON, challenge } }).catch(explain);
  }

  /** A secret that only this passkey can give, always the same one. It never leaves the device. */
  async readSecret(purpose: string, passkeyId?: string) {
    const optionsJSON = await this.api.post<PublicKeyCredentialRequestOptionsJSON>(
      '/account/confirmation/passkey/options',
    );
    const allowCredentials = optionsJSON.allowCredentials?.filter(
      ({ id }) => !passkeyId || id === passkeyId,
    );
    if (!allowCredentials?.length) throw new ApiProblem('passkeyMissing');
    const salt = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(purpose));
    const extensions = { ...optionsJSON.extensions, prf: { eval: { first: salt } } };
    const { id, clientExtensionResults } = await startAuthentication({
      optionsJSON: { ...optionsJSON, allowCredentials, extensions },
    }).catch(explain);
    const { prf } = clientExtensionResults as { prf?: { results?: { first?: BufferSource } } };
    const first = prf?.results?.first;
    return { id, secret: first && new Uint8Array(first as ArrayBuffer) };
  }

  private async use(optionsPath: string, answerPath: string) {
    await this.api.post(answerPath, await this.answer(optionsPath));
  }
}

function explain(error: unknown): never {
  const repeated =
    error instanceof WebAuthnError && error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED';
  throw new ApiProblem(repeated ? 'passkeyRepeated' : 'passkeyDismissed');
}
