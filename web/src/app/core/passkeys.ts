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
    const answer = await startRegistration({ optionsJSON }).catch(explain);
    return this.api.post<Passkey>('/account/passkeys', answer);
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

  private async use(optionsPath: string, answerPath: string) {
    await this.api.post(answerPath, await this.answer(optionsPath));
  }
}

function explain(error: unknown): never {
  const repeated =
    error instanceof WebAuthnError && error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED';
  throw new ApiProblem(repeated ? 'passkeyRepeated' : 'passkeyDismissed');
}
