import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { activity, configurationDrafts, serverLinks } from '../src/db/schema';
import { findPlace, writeServer } from '../src/domain/configuration';
import { encodeBase64Url } from '../src/security/encoding';
import type { Services } from '../src/services';
import { age, configurationRepository, registry } from './configuration-repository';
import { answerCalls } from './network';
import { SoftwarePasskey } from './software-passkey';
import { Browser, createTestServices, signIn } from './support';
import { seedVersionedApi } from './versioned-api';

const PLACE = { componentId: 'api', environment: 'pre' };
const RECIPIENT = `age1${'q'.repeat(58)}`;
const OTHER = `age1${'p'.repeat(58)}`;
const MACHINE = {
  name: 'raspberry',
  user: 'max',
  folder: '/home/max/api',
  system: 'linux',
  recipient: RECIPIENT,
};
const MAC = `${'A'.repeat(43)}=`;
const LOOKUP = '7KQ2MX94TB';
const compared = {
  phase: 'compared',
  version: 1,
  total: 3,
  differences: [
    { name: 'OLD', change: 'removed' },
    { name: 'PORT', change: 'changed' },
  ],
};

let services: Services;
let clock: { now: Date };
let ana: Browser;
let server: Browser;
let passkey: SoftwarePasskey;
let repository: ReturnType<typeof configurationRepository>;

const wait = (seconds: number) => {
  clock.now = new Date(clock.now.getTime() + seconds * 1000);
};
const as = (token: string) => ({ authorization: `Bearer ${token}` });
const readAs = (token: string) => server.send('GET', '/links/server', undefined, as(token));
const tell = (token: string, body: unknown) =>
  server.send('POST', '/links/server', body, as(token));
const open = async (machine = MACHINE) => (await server.post('/links', machine)).body;
const see = async (id: string) => (await ana.get(`/links/${id}`)).body;
const prepare = (id: string) => ana.get(`/links/${id}/approval?componentId=api&environment=pre`);
const setRegistry = (text: string) => {
  repository.head().files['registry.yaml'] = text;
};

async function approve(id: string, changes: Record<string, unknown> = {}) {
  const { statement, signers } = (await prepare(id)).body;
  const bytes = new TextEncoder().encode(statement);
  const challenge = encodeBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  return ana.post(`/links/${id}/approval`, {
    ...PLACE,
    endorsement: JSON.stringify({ statement, signers: [signers[0].signer] }),
    mac: MAC,
    answer: await passkey.sign(challenge),
    ...changes,
  });
}

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  ana = await signIn(services, 'ana');
  server = new Browser(services, '198.51.100.7');
  await seedVersionedApi(services);
  passkey = await SoftwarePasskey.create();
  const { challenge } = (await ana.post('/account/passkeys/options')).body;
  await ana.post('/account/passkeys', await passkey.register(challenge));
  repository = configurationRepository();
  setRegistry(registry(RECIPIENT));
  answerCalls([], repository.replies);
});
afterEach(() => vi.unstubAllGlobals());

describe('server links', () => {
  it('goes from the terminal to a version that is running', async () => {
    const { id, token, code, secondsLeft } = await open();
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(secondsLeft).toBe(600);
    expect((await readAs(token)).body).toEqual({ approval: null, application: null });
    expect(await see(id)).toMatchObject({ status: 'waiting', machine: MACHINE, isGone: false });

    expect((await approve(id)).status).toBe(204);
    const { approval } = (await readAs(token)).body;
    expect(approval).toMatchObject({ mac: MAC, account: 'ana' });
    expect(JSON.parse(approval.proof)).toMatchObject({ type: 'webauthn', signer: passkey.id });
    expect(JSON.parse(JSON.parse(approval.endorsement).statement)).toEqual({
      format: 1,
      link: id,
      path: 'demo/api/pre',
      recipient: RECIPIENT,
    });
    expect(repository.commits).toHaveLength(1);

    expect((await tell(token, compared)).status).toBe(204);
    expect(await see(id)).toMatchObject({ status: 'working', report: compared });
    const apply = (body: unknown) => ana.post(`/links/${id}/application`, body);
    expect((await apply({ version: 2, kept: [] })).status).toBe(409);
    expect((await apply({ version: 1, kept: ['PORT'] })).status).toBe(400);
    expect((await apply({ version: 1, kept: ['OLD'] })).status).toBe(204);
    expect((await apply({ version: 1, kept: [] })).status).toBe(409);
    expect((await readAs(token)).body.application).toEqual({ kept: ['OLD'] });

    await tell(token, { phase: 'restarting' });
    await tell(token, { phase: 'finished', version: 1, restarted: true });
    expect(await see(id)).toMatchObject({
      status: 'finished',
      report: { phase: 'finished', total: 3, restarted: true },
    });
    const { server: linked } = (await ana.get('/components/api/configuration/pre')).body;
    expect(linked).toMatchObject({ name: 'raspberry', version: 1 });
    const places = (await ana.get('/links/places')).body;
    expect(places.map(({ server }: { server: string | null }) => server)).toEqual([
      'raspberry',
      null,
    ]);
    const entries = await services.database.select().from(activity);
    expect(JSON.stringify(entries)).toContain('Versión 1 aplicada: demo/api/pre en raspberry');
  });

  it('finds it by its code, few times', async () => {
    const { id, code } = await open();
    const find = (typed: string) => ana.post('/links/find', { code: typed });
    expect((await find(code.toLowerCase().replace('-', ' '))).body).toEqual({ id });
    expect((await find('00000000')).status).toBe(401);
    for (let attempt = 0; attempt < 28; attempt++) await find('00000000');
    expect((await find(code)).status).toBe(429);
  });

  it('starts from an order that is only good once', async () => {
    const { id } = (await ana.post('/links/orders', { ...PLACE, lookup: LOOKUP })).body;
    expect(await see(id)).toMatchObject({ status: 'ordered', isGone: false });
    expect((await see(id)).place.path).toBe('demo/api/pre');
    const claim = () => server.post('/links/claim', { order: LOOKUP, ...MACHINE });
    const claimed = await claim();
    expect(claimed.body).toMatchObject({ id, secondsLeft: 600 });
    expect((await claim()).status).toBe(410);
    expect(await see(id)).toMatchObject({ status: 'waiting', place: PLACE });
    const berta = await signIn(services, 'berta');
    expect((await berta.get(`/links/${id}`)).status).toBe(410);
  });

  it('writes the key of a new server in the registry', async () => {
    setRegistry('# mío\nversion: 1\nrecipients: {}\nprojects: {}\n');
    const { id } = await open();
    expect((await approve(id)).status).toBe(204);
    const text = repository.head().files['registry.yaml'] ?? '';
    expect(text).toContain('# mío');
    const component = { repository: 'demo/api', name: 'API', project: 'Tienda' };
    expect(findPlace(text, component, 'pre')).toEqual({
      path: 'tienda/api/pre',
      recipient: RECIPIENT,
    });
  });

  it('does not take the place of another server without asking', async () => {
    setRegistry(registry(OTHER));
    const { id } = await open();
    expect((await prepare(id)).body.taken).toEqual({ isUsed: false });
    expect((await approve(id)).body.code).toBe('serverTaken');
    expect((await approve(id, { replace: true })).status).toBe(204);
  });

  it('does not take what is already encrypted for another', async () => {
    setRegistry(registry(OTHER));
    await services.database.insert(configurationDrafts).values({
      userId: 'ana-id',
      ...PLACE,
      environment: 'pre',
      changes: { KEY: { kind: 'secret', value: age('uno'), hidden: false } },
      updatedAt: services.now(),
    });
    const { id } = await open();
    expect((await prepare(id)).body.taken).toEqual({ isUsed: true });
    expect((await approve(id, { replace: true })).body.code).toBe('serverTaken');
  });

  it('only passes on what the passkey signed', async () => {
    const { id, token } = await open();
    const { statement, signers } = (await prepare(id)).body;
    const signer = signers[0].signer;
    const endorse = (said: string, by: unknown[]) =>
      approve(id, { endorsement: JSON.stringify({ statement: said, signers: by }) });
    expect(
      (await endorse(statement.replace('demo/api/pre', 'demo/api/pro'), [signer])).status,
    ).toBe(400);
    expect((await endorse(statement, [{ ...signer, publicKey: 'otra' }])).status).toBe(400);
    expect((await endorse(statement, [signer, { ...signer, id: 'otra' }])).status).toBe(404);
    const answer = await passkey.sign(encodeBase64Url(new Uint8Array(32)));
    expect((await approve(id, { answer })).body.code).toBe('passkeyRejected');
    expect((await readAs(token)).body.approval).toBeNull();
    expect((await approve(id)).status).toBe(204);
    expect((await approve(id)).status).toBe(410);
  });

  it('knows when the terminal is no longer there', async () => {
    const { id, token } = await open();
    wait(21);
    expect((await see(id)).isGone).toBe(true);
    await readAs(token);
    expect((await see(id)).isGone).toBe(false);
    await server.send('DELETE', '/links/server', undefined, as(token));
    expect((await see(id)).isGone).toBe(true);
    expect((await readAs(token)).status).toBe(410);
    wait(600);
    expect((await see(id)).code).toBe('accessRequestExpired');
  });

  it('listens to a server only after it is approved', async () => {
    const { id, token } = await open();
    expect((await tell(token, compared)).status).toBe(404);
    expect((await readAs('x'.repeat(43))).status).toBe(410);
    expect((await server.get('/links/server')).status).toBe(401);
    await approve(id);
    await tell(token, { phase: 'failed', step: 'passkey' });
    expect(await see(id)).toMatchObject({ status: 'failed', report: { step: 'passkey' } });
    expect((await ana.get('/components/api/configuration/pre')).body.server).toBeNull();
    const [stored] = await services.database.select().from(serverLinks);
    expect(JSON.stringify(stored)).not.toContain(token);
  });
});

it('keeps the rest of the registry', () => {
  const text = writeServer(registry(OTHER), 'demo/api/pro', 'demo/api', RECIPIENT);
  expect(text).toContain(OTHER);
  expect(text).toContain('repo: Demo/API');
  expect(text).toContain(`pro:\n            target: server\n            recipient: ${RECIPIENT}`);
});
