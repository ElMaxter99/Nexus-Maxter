import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { encodeBase64Url } from '../src/security/encoding';
import type { Services } from '../src/services';
import { age, configurationRepository } from './configuration-repository';
import { answerCalls } from './network';
import { SoftwarePasskey } from './software-passkey';
import { type Browser, createTestServices, signIn } from './support';
import { seedVersionedApi } from './versioned-api';

const PRE = '/components/api/configuration/pre';
const TREE = 'demo/api/pre';
const recipient = (letter: string) => `age1${letter.repeat(58)}`;
const [RECOVERY, NEW_RECOVERY, VIEWER, NEW_VIEWER] = ['q', 'p', 'z', 'r'].map(recipient) as [
  string,
  string,
  string,
  string,
];
const bare = `# Lo que hay en el servidor
version: 1
projects:
  demo:
    services:
      api:
        repo: Demo/API
        environments:
          pre: { target: server, recipient: age1server }
`;

let services: Services;
let ana: Browser;
let passkey: SoftwarePasskey;
let repository: ReturnType<typeof configurationRepository>;

const sha256 = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const digest = async (text: string) =>
  [...(await sha256(text))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const sign = async (text: string) => passkey.sign(encodeBase64Url(await sha256(text)));
const activation = () => ({ passkeyId: passkey.id, key: age('para la passkey') });
const secret = (text: string, hidden = false) => ({ kind: 'secret', value: age(text), hidden });

const create = (more = {}) =>
  ana.post('/vault', {
    recovery: RECOVERY,
    viewer: VIEWER,
    places: ['manager', 'paper'],
    activation: activation(),
    ...more,
  });

const manifestOf = async (version: number, files: Record<string, string>, hidden: string[]) =>
  JSON.stringify({
    format: 1,
    path: TREE,
    version,
    createdAt: '2026-12-23T20:00:00.000Z',
    files: Object.fromEntries(
      await Promise.all(
        Object.entries(files).map(async ([path, text]) => [path, await digest(text)]),
      ),
    ),
    hidden,
  });

async function publishSecrets() {
  await ana.put(`${PRE}/changes`, {
    changes: { ORS_API_KEY: secret('uno'), ENCRYPTION_KEY: secret('clave', true) },
  });
  const files = {
    'secrets/ENCRYPTION_KEY.age': age('clave'),
    'secrets/ORS_API_KEY.age': age('uno'),
  };
  const manifest = await manifestOf(1, files, ['ENCRYPTION_KEY']);
  const sent = { base: null, manifest, answer: await sign(manifest) };
  expect((await ana.post(`${PRE}/publication`, sent)).status).toBe(200);
}

async function rotation(more: { recovery?: string; viewer?: string; activation?: unknown } = {}) {
  const { commit, environments, drafts } = (await ana.get('/vault/contents')).body;
  const keys = { recovery: NEW_RECOVERY, viewer: VIEWER, ...more };
  const secrets = { ENCRYPTION_KEY: age('clave nueva'), ORS_API_KEY: age('uno nuevo') };
  const manifest = await manifestOf(
    environments[0].version + 1,
    {
      'secrets/ENCRYPTION_KEY.age': secrets.ENCRYPTION_KEY,
      'secrets/ORS_API_KEY.age': secrets.ORS_API_KEY,
    },
    ['ENCRYPTION_KEY'],
  );
  const batch = { format: 1, ...keys, manifests: [await digest(manifest)] };
  delete (batch as { activation?: unknown }).activation;
  return {
    commit,
    activation: null,
    ...keys,
    environments: [{ path: TREE, manifest, secrets }],
    drafts: drafts.map((draft: { secrets: object }) => ({
      ...draft,
      secrets: Object.fromEntries(Object.keys(draft.secrets).map((name) => [name, age('otro')])),
    })),
    answer: await sign(JSON.stringify(batch)),
  };
}

beforeEach(async () => {
  ({ services } = await createTestServices(await createTestDatabase()));
  ana = await signIn(services, 'ana');
  await seedVersionedApi(services);
  passkey = await SoftwarePasskey.create();
  const { challenge } = (await ana.post('/account/passkeys/options')).body;
  await ana.post('/account/passkeys', await passkey.register(challenge));
  repository = configurationRepository();
  repository.head().files['registry.yaml'] = bare;
  answerCalls([], repository.replies);
});
afterEach(() => vi.unstubAllGlobals());

describe('keys that open the secrets', () => {
  it('does not keep a secret until there is a recovery code', async () => {
    expect((await ana.get(PRE)).body.recipients).toEqual({ server: 'age1server' });
    expect(
      await ana.put(`${PRE}/changes`, { changes: { ORS_API_KEY: secret('uno') } }),
    ).toMatchObject({
      status: 409,
      body: { code: 'repositoryNotReady', reason: 'recovery' },
    });
  });

  it('adds the public keys to the registry and leaves the rest as it was', async () => {
    expect((await ana.get('/vault')).body).toEqual({ viewer: null, keys: {} });
    expect((await ana.get('/vault/recovery')).body).toEqual({ recovery: null });
    expect((await create()).status).toBe(204);
    const text = repository.head().files['registry.yaml'];
    expect(text).toContain('# Lo que hay en el servidor');
    expect(text).toContain('recipient: age1server');
    expect((await ana.get(PRE)).body.recipients).toMatchObject({
      recovery: RECOVERY,
      viewer: VIEWER,
    });
    expect((await ana.get('/vault')).body).toMatchObject({
      recovery: { recipient: RECOVERY, places: ['manager', 'paper'] },
      viewer: VIEWER,
      keys: { [passkey.id]: age('para la passkey') },
    });
    expect(await create()).toMatchObject({ status: 409, body: { code: 'alreadyDone' } });
  });

  it('only accepts the passkeys of the person', async () => {
    const other = { passkeyId: 'otra', key: age('x') };
    expect((await create({ activation: other })).status).toBe(404);
    expect((await create({ activation: null })).status).toBe(400);
    expect(repository.commits).toHaveLength(1);
    await create();
    const path = `/vault/keys/${passkey.id}`;
    expect((await ana.put(path, { viewer: VIEWER, key: age('dos') })).status).toBe(204);
    expect((await ana.put(path, { viewer: NEW_VIEWER, key: age('tres') })).status).toBe(409);
    expect((await ana.get('/vault')).body.keys).toEqual({ [passkey.id]: age('dos') });
  });

  it('tells a server how to accept a passkey', async () => {
    const { status, body } = await ana.get(`/vault/signers/${passkey.id}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ id: passkey.id, type: 'webauthn', origin: services.origin });
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
    const key = Uint8Array.from(atob(body.publicKey), (character) => character.charCodeAt(0));
    expect(await crypto.subtle.importKey('spki', key, algorithm, true, ['verify'])).toBeTruthy();
    expect((await ana.get('/vault/signers/otra')).status).toBe(404);
  });

  it('checks the code by its public key', async () => {
    await create();
    expect((await ana.post('/vault/check', { recovery: RECOVERY })).status).toBe(204);
    expect((await ana.post('/vault/check', { recovery: NEW_RECOVERY })).status).toBe(401);
  });

  it('stops when someone changes the keys in GitHub', async () => {
    await create();
    const files = repository.head().files;
    files['registry.yaml'] = (files['registry.yaml'] ?? '').replace(RECOVERY, NEW_RECOVERY);
    expect(await ana.get(PRE)).toMatchObject({
      status: 409,
      body: { code: 'repositoryNotReady', reason: 'keys' },
    });
  });
});

describe('changing the recovery code', () => {
  beforeEach(async () => {
    await create();
    await publishSecrets();
    await ana.put(`${PRE}/changes`, { changes: { ORS_API_KEY: secret('sin publicar') } });
  });

  it('publishes every environment again with one signature', async () => {
    const sent = await rotation();
    const response = await ana.post('/vault/rotation', sent);
    expect(response.status).toBe(204);
    expect(repository.commits).toHaveLength(4);
    const { files } = repository.head();
    expect(files['registry.yaml']).toContain(NEW_RECOVERY);
    expect(files[`${TREE}/secrets/ENCRYPTION_KEY.age`]).toBe(age('clave nueva'));
    const proof = JSON.parse(files[`${TREE}/manifest.sig`] ?? '');
    expect(JSON.parse(proof.batch)).toMatchObject({
      recovery: NEW_RECOVERY,
      manifests: [await digest(files[`${TREE}/manifest.json`] ?? '')],
    });
    expect((await ana.get(PRE)).body).toMatchObject({ published: { version: 2 }, unsigned: false });
    expect((await ana.get(`${PRE}/secrets`)).body).toEqual({
      ENCRYPTION_KEY: age('clave nueva'),
      ORS_API_KEY: age('otro'),
    });
    expect((await ana.get('/vault')).body).toMatchObject({
      recovery: { recipient: NEW_RECOVERY, places: ['manager', 'paper'] },
      keys: { [passkey.id]: age('para la passkey') },
    });
  });

  it('forgets the other passkeys when the key that opens the secrets changes', async () => {
    const key = { passkeyId: passkey.id, key: age('nueva') };
    const second = await SoftwarePasskey.create();
    const { challenge } = (await ana.post('/account/passkeys/options')).body;
    await ana.post('/account/passkeys', await second.register(challenge));
    await ana.put(`/vault/keys/${second.id}`, { viewer: VIEWER, key: age('segunda') });
    const sent = await rotation({ viewer: NEW_VIEWER });
    expect((await ana.post('/vault/rotation', sent)).status).toBe(400);
    expect((await ana.post('/vault/rotation', { ...sent, activation: key })).status).toBe(204);
    expect((await ana.get('/vault')).body).toMatchObject({ viewer: NEW_VIEWER });
    expect((await ana.get('/vault')).body.keys).toEqual({ [passkey.id]: age('nueva') });
  });

  it('changes nothing when something does not match', async () => {
    const sent = await rotation();
    const refused = async (more: object) =>
      (await ana.post('/vault/rotation', { ...sent, ...more })).status;
    expect(await refused({ recovery: RECOVERY })).toBe(401);
    expect(await refused({ environments: [] })).toBe(409);
    expect(await refused({ drafts: [] })).toBe(409);
    expect(await refused({ commit: 'otro' })).toBe(409);
    const [environment] = sent.environments;
    expect(await refused({ environments: [{ ...environment, secrets: {} }] })).toBe(409);
    expect(repository.commits).toHaveLength(3);
    repository.state.stale = true;
    expect(await refused({})).toBe(409);
    expect((await ana.get('/vault')).body.recovery.recipient).toBe(RECOVERY);
  });

  it('does not sign what someone changed in GitHub', async () => {
    repository.head().files[`${TREE}/config.env`] = 'LOG_LEVEL=debug\n';
    expect(await ana.get('/vault/contents')).toMatchObject({
      status: 409,
      body: { code: 'checksFailed', reason: 'unsigned' },
    });
  });
});
