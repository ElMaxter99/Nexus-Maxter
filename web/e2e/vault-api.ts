import type { Page } from '@playwright/test';
import { armor, Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { component, configured, pre, pro } from './configuration-api';
import { SetupApi } from './setup-api';

const home = '/components/c1/configuration';
export const values: Record<string, string> = {
  ENCRYPTION_KEY: 'ejemplo-oculto',
  MONGO_DOCKER_URI: 'mongodb://ejemplo@mongo:27017/radar?a=1#b',
  ORS_API_KEY: 'ors_ejemplo_7Kq2',
  REDIS_URL: 'rediss://ejemplo',
};

async function seal(text: string, recipients: (string | null)[]) {
  const encrypter = new Encrypter();
  for (const recipient of recipients) if (recipient) encrypter.addRecipient(recipient);
  return `${armor.encode(await encrypter.encrypt(text)).trimEnd()}\n`;
}

type Keys = { recovery: string | null; viewer: string | null };
type Creation = Keys & {
  places: string[];
  activation: { passkeyId: string; key: string } | null;
};
type Rotation = Creation & {
  environments: { path: string; manifest: string; secrets: Record<string, string> }[];
};

/** What Nexus keeps about the keys, with secrets that are really encrypted. */
export class VaultApi {
  readonly keys: Record<string, string> = {};
  recovery: { recipient: string; places: string[]; createdAt: string; checkedAt: string } | null =
    null;
  viewer: string | null = null;
  secrets: Record<string, string> = {};
  version = 12;
  api!: SetupApi;
  private server = '';

  static async start(page: Page, more: Parameters<typeof SetupApi.start>[1] = {}) {
    const vault = new VaultApi();
    vault.server = await identityToRecipient(await generateX25519Identity());
    const none = { status: 204 };
    const recipients = () => ({
      server: vault.server,
      ...(vault.recovery && { recovery: vault.recovery.recipient }),
      ...(vault.viewer && { viewer: vault.viewer }),
    });
    const read = (configuration: object) => () => ({
      body: { ...configuration, recipients: recipients() },
    });
    vault.api = await SetupApi.start(page, {
      ...configured,
      'GET /components/c1': component,
      [`GET ${home}/pre`]: read(pre),
      [`GET ${home}/pro`]: read(pro),
      [`GET ${home}/pre/secrets`]: () => ({ body: vault.secrets }),
      [`GET ${home}/pro/secrets`]: () => ({ body: vault.secrets }),
      'GET /vault': () => ({
        body: { recovery: vault.recovery, viewer: vault.viewer, keys: vault.keys },
      }),
      'GET /vault/recovery': () => ({ body: { recovery: vault.recovery?.recipient ?? null } }),
      'POST /vault': (request) => {
        vault.keep(request.postDataJSON() as Creation);
        return none;
      },
      'POST /vault/check': (request) => {
        const { recovery } = request.postDataJSON() as { recovery: string };
        if (recovery !== vault.recovery?.recipient) {
          return { status: 401, body: { code: 'invalidCode' } };
        }
        vault.recovery.checkedAt = new Date().toISOString();
        return none;
      },
      'GET /vault/contents': () => ({
        body: {
          repository: 'acme/nexus-config',
          commit: 'c1',
          recipients: recipients(),
          environments: [
            {
              path: 'radar/api/pre',
              server: vault.server,
              version: vault.version,
              files: {},
              hidden: ['ENCRYPTION_KEY'],
              secrets: vault.secrets,
            },
          ],
          drafts: [],
        },
      }),
      'POST /vault/rotation': (request) => {
        const sent = request.postDataJSON() as Rotation;
        if (sent.viewer !== vault.viewer) for (const id in vault.keys) delete vault.keys[id];
        vault.keep({ ...sent, places: vault.recovery?.places ?? [] });
        vault.secrets = sent.environments[0]?.secrets ?? {};
        vault.version += 1;
        return none;
      },
      ...more,
    });
    return vault;
  }

  /** Encrypts the values for whoever can open them now. */
  async fill() {
    const { recovery, viewer, server } = this;
    for (const [name, value] of Object.entries(values)) {
      const readers = [server, recovery?.recipient ?? null];
      if (name !== 'ENCRYPTION_KEY') readers.push(viewer);
      this.secrets[name] = await seal(value, readers);
    }
  }

  answerSigner(passkeyId: string) {
    this.api.answer(`GET /vault/signers/${encodeURIComponent(passkeyId)}`, {
      id: passkeyId,
      type: 'webauthn',
    });
  }

  private keep({ recovery, viewer, places, activation }: Creation) {
    const now = new Date().toISOString();
    this.recovery = { recipient: recovery ?? '', places, createdAt: now, checkedAt: now };
    this.viewer = viewer;
    if (activation) {
      this.keys[activation.passkeyId] = activation.key;
      this.answerSigner(activation.passkeyId);
    }
  }
}
