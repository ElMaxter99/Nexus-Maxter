import { Injectable, inject } from '@angular/core';
import {
  browserSupportsWebAuthn,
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

  confirm() {
    return this.use('/account/confirmation/passkey/options', '/account/confirmation/passkey');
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

  private async use(optionsPath: string, answerPath: string) {
    const optionsJSON = await this.api.post<PublicKeyCredentialRequestOptionsJSON>(optionsPath);
    const answer = await startAuthentication({ optionsJSON }).catch(explain);
    await this.api.post(answerPath, answer);
  }
}

function explain(error: unknown): never {
  const repeated =
    error instanceof WebAuthnError && error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED';
  throw new ApiProblem(repeated ? 'passkeyRepeated' : 'passkeyDismissed');
}
