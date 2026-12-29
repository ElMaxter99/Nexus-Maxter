import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { configurationDrafts, passkeys } from '../src/db/schema';
import { encodeBase64Url } from '../src/security/encoding';
import type { Services } from '../src/services';
import { answerCalls, type Call, failure, type Reply } from './network';
import { SoftwarePasskey } from './software-passkey';
import { type Browser, createTestServices, signIn } from './support';
import { seedVersionedApi } from './versioned-api';

const PRE = '/components/api/configuration/pre';
const TREE = 'demo/api/pre';
const CONFIG_REPO = 'https://api.github.com/repos/demo/nexus-config';
const age = (text: string) =>
  `-----BEGIN AGE ENCRYPTED FILE-----\n${btoa(text)}\n-----END AGE ENCRYPTED FILE-----\n`;

const registry = (server = 'age1server') => `
version: 1
recipients: { recovery: age1recovery, viewer: age1viewer }
projects:
  demo:
    services:
      api:
        repo: Demo/API
        environments:
          pre: { target: server, recipient: ${server} }
`;
const spec = `
version: 1
services:
  api:
    variables:
      LOG_LEVEL:
      CORS_ORIGINS: { optional: true }
      ORS_API_KEY: { secret: true }
      ENCRYPTION_KEY: { secret: true, view: never }
      API_PORT: { default: 3303 }
`;

type Commit = { sha: string; author: string; files: Record<string, string> };

/** The private repository that keeps the configuration, as GitHub would show it. */
function configurationRepository() {
  const commits: Commit[] = [
    { sha: '0'.repeat(40), author: 'Maxter', files: { 'registry.yaml': registry() } },
  ];
  const state = { isPrivate: true, spec: spec as string | null, stale: false };
  const head = () => commits.at(-1) as Commit;
  const at = (expression: string) => {
    const [sha = '', path = ''] = expression.split(/:(.*)/s);
    const commit = commits.find((one) => one.sha === sha);
    const text = commit?.files[path];
    return text === undefined ? null : { text };
  };
  const filesIn = (expression: string) => {
    const [sha, path] = expression.split(/:(.*)/s);
    const files = commits.find((one) => one.sha === sha)?.files ?? {};
    const entries = Object.entries(files)
      .filter(([name]) => name.startsWith(`${path}/`))
      .map(([name, text]) => ({ name: name.replace(`${path}/`, ''), object: { text } }));
    return entries.length > 0 ? { entries } : null;
  };

  function graphql({ body }: Call) {
    const { query, variables } = JSON.parse(body);
    if (query.startsWith('mutation')) {
      const [update] = variables.input.refUpdates;
      if (state.stale || update.beforeOid !== head().sha) {
        return { data: {}, errors: [{ message: 'Reference update failed' }] };
      }
      commits.push(pending.find(({ sha }) => sha === update.afterOid) as Commit);
      return { data: {} };
    }
    expect(variables).toMatchObject({ owner: 'demo', name: 'nexus-config' });
    if (query.includes('history(')) {
      const nodes = commits
        .filter(({ files }, index) => {
          const path = variables.manifest;
          return files[path] !== commits[index - 1]?.files[path];
        })
        .toReversed()
        .map(({ sha, author, files }) => ({
          oid: sha,
          author: { name: author },
          config: files[variables.config] ? { object: { text: files[variables.config] } } : null,
          manifest: { object: { text: files[variables.manifest] } },
        }));
      return { data: { repository: { defaultBranchRef: { target: { history: { nodes } } } } } };
    }
    if (query.includes('isPrivate')) {
      const text = head().files['registry.yaml'];
      return {
        data: {
          repository: {
            isPrivate: state.isPrivate,
            defaultBranchRef: { name: 'master', target: { oid: head().sha } },
            registry: text ? { text } : null,
          },
        },
      };
    }
    return {
      data: {
        repository: {
          registry: at(variables.registry),
          config: at(variables.config),
          manifest: at(variables.manifest),
          secrets: filesIn(variables.secrets),
        },
      },
    };
  }

  const trees: Record<string, string>[] = [];
  const pending: Commit[] = [];
  const replies: Record<string, Reply> = {
    'POST https://api.github.com/graphql': graphql,
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    [`GET ${CONFIG_REPO}`]: { node_id: 'R_2' },
    'GET https://api.github.com/repos/demo/api/contents/nexus.yaml': () =>
      state.spec ? new Response(state.spec) : failure(404),
    [`POST ${CONFIG_REPO}/git/trees`]: ({ body }: Call) => {
      const files = { ...head().files };
      for (const { path, content, sha } of JSON.parse(body).tree) {
        if (sha === null) delete files[path];
        else files[path] = content;
      }
      return { sha: `tree-${trees.push(files) - 1}` };
    },
    [`POST ${CONFIG_REPO}/git/commits`]: ({ body }: Call) => {
      const { tree, author } = JSON.parse(body);
      const sha = String(commits.length + pending.length).padStart(40, '0');
      const files = trees[Number(tree.replace('tree-', ''))] ?? {};
      pending.push({ sha, author: author.name, files });
      return { sha };
    },
  };
  const commitReads = new Proxy(replies, {
    get: (target, key: string) =>
      target[key] ??
      (key.startsWith(`GET ${CONFIG_REPO}/git/commits/`) ? { tree: { sha: 'tree' } } : undefined),
  });
  return { commits, head, state, replies: commitReads };
}

let services: Services;
let ana: Browser;
let calls: Call[];
let passkey: SoftwarePasskey;
let repository: ReturnType<typeof configurationRepository>;

const describePre = async () => (await ana.get(PRE)).body;
const save = (changes: Record<string, unknown>) => ana.put(`${PRE}/changes`, { changes });
const value = (text: string) => ({ kind: 'value', value: text });
const secret = (text: string, hidden = false) => ({ kind: 'secret', value: age(text), hidden });

const sha256 = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const digest = async (text: string) =>
  [...(await sha256(text))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

async function sign(version: number, files: Record<string, string>, hidden: string[] = []) {
  const listed = await Promise.all(
    Object.entries(files).map(async ([path, text]) => [path, await digest(text)]),
  );
  const manifest = `${JSON.stringify({
    format: 1,
    path: TREE,
    version,
    createdAt: '2026-12-23T20:00:00.000Z',
    files: Object.fromEntries(listed),
    hidden,
  })}\n`;
  const answer = await passkey.sign(encodeBase64Url(await sha256(manifest)));
  return { manifest, answer };
}

async function publish(
  version: number,
  files: Record<string, string>,
  { hidden = [], base }: { hidden?: string[]; base?: string } = {},
) {
  const published = (await describePre()).published;
  return ana.post(`${PRE}/publication`, {
    base: base ?? published?.fingerprint ?? null,
    ...(await sign(version, files, hidden)),
  });
}

const first = {
  'config.env': 'LOG_LEVEL=debug\n',
  'secrets/ENCRYPTION_KEY.age': age('clave'),
  'secrets/ORS_API_KEY.age': age('uno'),
};

async function publishFirst() {
  await save({
    LOG_LEVEL: value('debug'),
    ORS_API_KEY: secret('uno'),
    ENCRYPTION_KEY: secret('clave', true),
  });
  return publish(1, first, { hidden: ['ENCRYPTION_KEY'] });
}

beforeEach(async () => {
  ({ services } = await createTestServices(await createTestDatabase()));
  ana = await signIn(services, 'ana');
  await seedVersionedApi(services);
  passkey = await SoftwarePasskey.create();
  const { challenge } = (await ana.post('/account/passkeys/options')).body;
  await ana.post('/account/passkeys', await passkey.register(challenge));
  calls = [];
  repository = configurationRepository();
  answerCalls(calls, repository.replies);
});
afterEach(() => vi.unstubAllGlobals());

describe('configuration of a component', () => {
  it('says what is declared and what is missing', async () => {
    const found = await describePre();
    expect(found).toMatchObject({
      repository: 'demo/nexus-config',
      path: TREE,
      recipients: { server: 'age1server', recovery: 'age1recovery', viewer: 'age1viewer' },
      published: null,
      unsigned: false,
      declared: true,
      missing: ['ENCRYPTION_KEY', 'LOG_LEVEL', 'ORS_API_KEY'],
    });
    expect(found.variables[0]).toMatchObject({ name: 'API_PORT', kind: 'none', change: null });
  });

  it('keeps the changes apart until they are published', async () => {
    expect((await save({ LOG_LEVEL: value('debug'), ORS_API_KEY: secret('uno') })).status).toBe(
      204,
    );
    const { variables, missing } = await describePre();
    expect(variables).toContainEqual(
      expect.objectContaining({ name: 'LOG_LEVEL', value: 'debug', change: 'added' }),
    );
    expect(missing).toEqual(['ENCRYPTION_KEY']);
    expect(repository.commits).toHaveLength(1);

    await ana.post(`${PRE}/discard`, { names: ['LOG_LEVEL'] });
    expect(Object.keys((await ana.get(`${PRE}/secrets`)).body)).toEqual(['ORS_API_KEY']);
    await ana.post(`${PRE}/discard`, {});
    expect((await ana.get(`${PRE}/secrets`)).body).toEqual({});
  });

  it('publishes a version signed with a passkey', async () => {
    expect(await publishFirst()).toMatchObject({ status: 200, body: { version: 1 } });
    const { files, author } = repository.head();
    expect(files[`${TREE}/config.env`]).toBe(first['config.env']);
    expect(files['registry.yaml']).toBe(registry());
    expect(author).toBe('ana');
    expect(JSON.parse(files[`${TREE}/manifest.sig`] ?? '')).toMatchObject({
      type: 'webauthn',
      signer: passkey.id,
    });
    const found = await describePre();
    expect(found).toMatchObject({ published: { version: 1 }, unsigned: false, missing: [] });
    expect(found.variables).toContainEqual(
      expect.objectContaining({ name: 'ENCRYPTION_KEY', hidden: true, change: null }),
    );
    expect(await services.database.select().from(configurationDrafts)).toEqual([]);
  });

  it('removes and changes what was published', async () => {
    await publishFirst();
    await save({ ORS_API_KEY: { kind: 'removed' }, LOG_LEVEL: value('info') });
    const { variables } = await describePre();
    expect(variables).toContainEqual(
      expect.objectContaining({ name: 'LOG_LEVEL', change: 'changed', previous: 'debug' }),
    );
    const { 'secrets/ORS_API_KEY.age': _, ...rest } = first;
    const next = { ...rest, 'config.env': 'LOG_LEVEL=info\n' };
    expect((await publish(2, next, { hidden: ['ENCRYPTION_KEY'] })).status).toBe(200);
    expect(repository.head().files[`${TREE}/secrets/ORS_API_KEY.age`]).toBeUndefined();
  });

  it('forgets a change that leaves everything as it was', async () => {
    await publishFirst();
    await save({ LOG_LEVEL: value('info') });
    await save({ LOG_LEVEL: value('debug') });
    expect(await services.database.select().from(configurationDrafts)).toEqual([]);
  });

  it('refuses what does not match what was signed', async () => {
    await save({ LOG_LEVEL: value('debug') });
    const files = { 'config.env': 'LOG_LEVEL=debug\n' };
    const altered = await publish(1, { 'config.env': 'LOG_LEVEL=info\n' });
    expect(altered).toMatchObject({ status: 409, body: { code: 'repositoryChanged' } });
    expect(await publish(2, files)).toMatchObject({ status: 400 });
    expect(await publish(1, files, { hidden: ['LOG_LEVEL'] })).toMatchObject({ status: 409 });

    const other = await sign(1, files);
    const { answer } = await sign(1, {});
    expect(
      await ana.post(`${PRE}/publication`, { base: null, manifest: other.manifest, answer }),
    ).toMatchObject({ status: 401, body: { code: 'passkeyRejected' } });
    await services.database.delete(passkeys);
    expect(await publish(1, files)).toMatchObject({ status: 401 });
    expect(repository.commits).toHaveLength(1);
  });

  it('does not publish over a newer version', async () => {
    await publishFirst();
    await save({ LOG_LEVEL: value('info') });
    const files = { ...first, 'config.env': 'LOG_LEVEL=info\n' };
    const stale = await publish(2, files, { hidden: ['ENCRYPTION_KEY'], base: 'older' });
    expect(stale).toMatchObject({ status: 409, body: { code: 'repositoryChanged' } });
    repository.state.stale = true;
    expect(await publish(2, files, { hidden: ['ENCRYPTION_KEY'] })).toMatchObject({ status: 409 });
    expect((await describePre()).variables).toContainEqual(
      expect.objectContaining({ name: 'LOG_LEVEL', change: 'changed' }),
    );
  });

  it('warns when the repository changed without a signature', async () => {
    await publishFirst();
    repository.head().files[`${TREE}/config.env`] = 'LOG_LEVEL=trace\n';
    expect(await describePre()).toMatchObject({ unsigned: true });
    const files = { ...first, 'config.env': 'LOG_LEVEL=trace\n' };
    expect(await publish(2, files, { hidden: ['ENCRYPTION_KEY'] })).toMatchObject({
      status: 409,
      body: { code: 'checksFailed', reason: 'unsigned' },
    });
  });

  it('proposes the file that declares what the application needs', async () => {
    const rules = { secret: false, file: false, hidden: false };
    const variables = {
      ORS_API_KEY: { ...rules, secret: true },
      LOG_LEVEL: rules,
      ENCRYPTION_KEY: { ...rules, secret: true, hidden: true },
    };
    const propose = () => ana.post(`${PRE}/specification`, { variables });
    const API = 'https://api.github.com/repos/demo/api';
    const written: { tree?: { path: string; content: string }[] } = {};
    let opened: unknown;
    answerCalls(
      calls,
      new Proxy(repository.replies, {
        get(target, key: string) {
          if (key.startsWith(`GET ${API}/git/ref/heads/nexus/`)) return () => failure(404);
          if (key.startsWith(`GET ${API}/git/ref/`)) return { object: { sha: 'base' } };
          if (key.startsWith(`GET ${API}/git/commits/`)) return { tree: { sha: 'tree' } };
          if (key.startsWith(`GET ${API}/pulls`)) return [];
          if (key === `POST ${API}/git/trees`) {
            return ({ body }: Call) => {
              written.tree = JSON.parse(body).tree;
              return { sha: 'new-tree' };
            };
          }
          if (key === `POST ${API}/git/commits`) return { sha: 'new' };
          if (key === `POST ${API}/git/refs`) return { ref: 'nexus' };
          if (key === `POST ${API}/pulls`) {
            return ({ body }: Call) => {
              opened = JSON.parse(body);
              return { number: 24, html_url: 'https://github.com/demo/api/pull/24' };
            };
          }
          return Reflect.get(target, key);
        },
      }),
    );
    expect(await propose()).toMatchObject({ status: 409, body: { code: 'alreadyDone' } });

    repository.state.spec = '# De la web\nversion: 1\nservices:\n  web: { variables: {} }\n';
    expect(await propose()).toMatchObject({
      status: 200,
      body: { number: 24, url: 'https://github.com/demo/api/pull/24' },
    });
    expect(written.tree?.[0]).toMatchObject({
      path: 'nexus.yaml',
      content: `# De la web
version: 1
services:
  web: { variables: {} }
  api:
    variables:
      ENCRYPTION_KEY:
        secret: true
        view: never
      LOG_LEVEL:
      ORS_API_KEY:
        secret: true
`,
    });
    expect(opened).toMatchObject({ base: expect.any(String) });

    repository.state.spec = 'version: 1\nservices: [';
    expect(await propose()).toMatchObject({
      status: 409,
      body: { code: 'repositoryNotReady', reason: 'specification' },
    });
  });

  it('lists the versions and restores one', async () => {
    await publishFirst();
    await save({ LOG_LEVEL: value('info'), ORS_API_KEY: secret('dos') });
    const second = {
      ...first,
      'config.env': 'LOG_LEVEL=info\n',
      'secrets/ORS_API_KEY.age': age('dos'),
    };
    await publish(2, second, { hidden: ['ENCRYPTION_KEY'] });

    const versions = (await ana.get(`${PRE}/versions`)).body;
    expect(versions).toMatchObject([
      { version: 2, author: 'ana', changed: ['LOG_LEVEL', 'ORS_API_KEY'] },
      { version: 1, changed: ['ENCRYPTION_KEY', 'LOG_LEVEL', 'ORS_API_KEY'] },
    ]);
    const restore = () => ana.post(`${PRE}/versions/${versions[1].commit}/restore`);
    expect((await restore()).status).toBe(204);
    expect((await ana.get(`${PRE}/secrets`)).body.ORS_API_KEY).toBe(age('uno'));

    repository.head().files['registry.yaml'] = registry('age1other');
    expect(await restore()).toMatchObject({ status: 409, body: { code: 'notSupported' } });
  });

  it('never stores in the clear what the application declares as secret', async () => {
    expect((await save({ ORS_API_KEY: value('visible') })).status).toBe(400);
    expect((await save({ LOG_LEVEL: secret('x') })).status).toBe(400);
    expect((await save({ OTHER: { ...secret('x'), value: 'visible' } })).status).toBe(400);
    expect((await save({ 'no válido': value('x') })).status).toBe(400);
    expect((await save({ LOG_LEVEL: value('dos\nlíneas') })).status).toBe(400);
    repository.state.spec = null;
    expect((await save({ ORS_API_KEY: value('visible') })).status).toBe(204);
    expect(await describePre()).toMatchObject({ declared: false, missing: [] });
  });

  it('says why the repository is not ready', async () => {
    const reason = async () => (await ana.get(PRE)).body;
    repository.state.isPrivate = false;
    expect(await reason()).toEqual({ code: 'repositoryNotReady', reason: 'public' });
    repository.state.isPrivate = true;
    expect((await ana.get('/components/api/configuration/pro')).body).toEqual({
      code: 'repositoryNotReady',
      reason: 'environment',
    });
    repository.head().files = {};
    expect(await reason()).toEqual({ code: 'repositoryNotReady', reason: 'registry' });
  });

  it('belongs to its owner', async () => {
    const leo = await signIn(services, 'leo');
    expect((await leo.get(PRE)).status).toBe(404);
    expect((await ana.get('/components/api/configuration/otro')).status).toBe(404);
    expect(calls).toEqual([]);
  });
});
