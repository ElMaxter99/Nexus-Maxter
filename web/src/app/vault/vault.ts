import { Injectable, inject } from '@angular/core';
import { generateX25519Identity, identityToRecipient } from 'age-encryption';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Passkeys } from '../core/passkeys';
import { openText, sealText } from './age';
import { deriveIdentity, openCode } from './recovery-code';
import type { Rotated, VaultContents } from './rotation';

export const hideouts = ['manager', 'paper', 'usb', 'other'] as const;
export type Hideout = (typeof hideouts)[number];
export type VaultState = {
  recovery: {
    recipient: string;
    places: Hideout[];
    createdAt: string;
    checkedAt: string;
  } | null;
  viewer: string | null;
  /** The key that opens the secrets, encrypted for each passkey that can use it. */
  keys: Partial<Record<string, string>>;
};
export type Activation = { passkeyId: string; key: string };

const PURPOSE = 'nexus viewer v1';

/** Opens secrets in this device. Nexus only keeps what it cannot read. */
@Injectable({ providedIn: 'root' })
export class Vault {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly passkeys = inject(Passkeys);

  read() {
    return this.api.get<VaultState>('/vault');
  }

  /** Also finds the code created from another Nexus with the same repository. */
  async findRecovery() {
    return (await this.api.get<{ recovery: string | null }>('/vault/recovery')).recovery;
  }

  /** Asks for a passkey and gives the key that opens every secret that is not hidden. */
  async open(state: VaultState) {
    const { id, secret } = await this.passkeys.readSecret(PURPOSE);
    const key = state.keys[id];
    if (!secret || !key) throw new ApiProblem('passkeyUnable');
    return openText(key, await deriveIdentity(secret, PURPOSE));
  }

  /** Leaves the key ready to be opened with the passkey that answers. */
  async activate(viewer: string, passkeyId?: string): Promise<Activation> {
    const { id, secret } = await this.passkeys.readSecret(PURPOSE, passkeyId);
    if (!secret) throw new ApiProblem('passkeyUnable');
    const recipient = await identityToRecipient(await deriveIdentity(secret, PURPOSE));
    return { passkeyId: id, key: await sealText(viewer, [recipient]) };
  }

  async createViewer(): Promise<{ viewer: string; activation: Activation }> {
    const identity = await generateX25519Identity();
    const activation = await this.activate(identity);
    return { viewer: await identityToRecipient(identity), activation };
  }

  /** Without a passkey that can open secrets, there is still the code. */
  async create(code: string, places: Hideout[]) {
    const { recipient: recovery } = await openCode(code);
    const keys = await this.createViewer().catch((error: unknown) => {
      const isUnable =
        error instanceof ApiProblem && ['passkeyUnable', 'passkeyMissing'].includes(error.code);
      if (!isUnable) throw error;
      return { viewer: null, activation: null };
    });
    return this.confirmation.guard(() => this.api.post('/vault', { recovery, places, ...keys }));
  }

  async activateOther(state: VaultState, passkeyId: string) {
    const identity = await this.open(state);
    const { key } = await this.activate(identity, passkeyId);
    const viewer = await identityToRecipient(identity);
    const path = `/vault/keys/${encodeURIComponent(passkeyId)}`;
    const outcome = await this.confirmation.guard(() => this.api.put(path, { viewer, key }));
    return outcome !== cancelled;
  }

  /** Everything that has to be encrypted again. */
  readContents() {
    return this.confirmation.guard(() => this.api.get<VaultContents>('/vault/contents'));
  }

  /** Signs once for every environment and publishes them all together. */
  async rotate({ request, batch }: Rotated, activation: Activation | null) {
    const answer = await this.passkeys.sign(batch);
    const outcome = await this.confirmation.guard(() =>
      this.api.post('/vault/rotation', { ...request, activation, answer }),
    );
    return outcome !== cancelled;
  }

  /** What the server has to accept from now on, as nexus-config writes it. */
  async readSigner(passkeyId: string) {
    const path = `/vault/signers/${encodeURIComponent(passkeyId)}`;
    const signer = JSON.stringify(await this.api.get<object>(path));
    return `sudo nexus-config signer '${signer}' /etc/nexus/*.json`;
  }

  async check(code: string) {
    const { recipient } = await openCode(code);
    await this.api.post('/vault/check', { recovery: recipient });
  }
}
