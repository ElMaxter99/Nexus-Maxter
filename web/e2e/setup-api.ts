import type { Page, Request } from '@playwright/test';
import nacl from 'tweetnacl';

type Answer = { status?: number; body?: unknown };
type Reply = 'pending' | object | ((request: Request) => Answer);

export const failure = (code: string, details = {}, status = 502): (() => Answer) => {
  const body = { code, ...details };
  return () => ({ status, body });
};

const repositories = [
  { name: 'acme/tienda-api', private: true, defaultBranch: 'main' },
  { name: 'acme/tienda-web', private: false, defaultBranch: 'main' },
  { name: 'nube/agenda', private: true, defaultBranch: 'main' },
];

export const currentWorkflows = [
  {
    file: 'deploy-pre.yml',
    name: 'PRE',
    input: 'ref',
    accepts: 'ref',
    secrets: ['REGISTRY_TOKEN'],
  },
  {
    file: 'deploy-prod.yml',
    name: 'PRO',
    input: 'tag',
    accepts: 'tag',
    secrets: ['REGISTRY_TOKEN'],
  },
];
const [pre, pro] = currentWorkflows;

export const inspection = {
  defaultBranch: 'main',
  private: true,
  obstacles: [] as object[],
  files: ['Dockerfile', 'package-lock.json'],
  scripts: ['build', 'build:pre', 'test'],
  workflows: [] as object[],
  savedSecrets: [] as string[],
  environments: {},
};

export const withWorkflows = {
  ...inspection,
  workflows: currentWorkflows,
  savedSecrets: ['REGISTRY_TOKEN'],
  environments: { pre, pro },
};

const workflowPath = (file: string) => `.github/workflows/${file}`;
export const preview = {
  obstacles: [],
  files: [
    { path: workflowPath('ci.yml'), state: 'foreign', written: false },
    { path: workflowPath('nexus-deploy-pre.yml'), state: 'new', written: true },
    { path: workflowPath('nexus-deploy-pro.yml'), state: 'new', written: true },
  ],
  secrets: [
    { name: 'NEXUS_ENV_PRE', environment: 'pre', saved: true },
    { name: 'NEXUS_ENV_PRO', environment: 'pro', saved: false },
  ],
  environments: { pre, pro },
};

const component = { id: 'c1', projectId: 'p1', name: 'tienda-api' };
export const componentSetup = {
  component,
  repository: 'acme/tienda-api',
  defaultBranch: 'main',
  template: { id: 'server', version: 2 },
  installed: 1,
  version: 'v1.4.2',
  settings: { environments: { pro: {} } },
};

export const keys = nacl.box.keyPair();

const replies: Record<string, Reply> = {
  'GET /projects/p1': { id: 'p1', name: 'Tienda', components: [{ id: 'c9', name: 'tienda-app' }] },
  'GET /connections': [
    { provider: 'github', account: 'acme' },
    { provider: 'vercel', account: 'acme' },
    { provider: 'render', account: 'acme' },
    { provider: 'npm', account: 'acme' },
  ],
  'GET /connections/github': { manageUrl: 'https://github.com/settings/installations' },
  'GET /connections/github/repositories': repositories,
  'GET /connections/github/repositories/acme/tienda-api': {
    ...repositories[0],
    branches: ['main', 'develop'],
  },
  'GET /connections/github/repositories/acme/tienda-web': {
    ...repositories[1],
    branches: ['main', 'develop'],
  },
  'GET /connections/vercel/projects': [
    { id: 'v1', name: 'tienda-web', repository: 'acme/tienda-web', productionBranch: 'main' },
    { id: 'v2', name: 'otra', repository: 'acme/otra', productionBranch: 'main' },
  ],
  'GET /connections/render/services': [
    { id: 'r1', name: 'tienda-tareas', repository: 'acme/tienda-tareas', branch: 'main' },
    { id: 'r2', name: 'tienda-correo', repository: 'acme/tienda-correo', branch: 'main' },
  ],
  'POST /setup/inspection': inspection,
  'POST /setup/preview': preview,
  'POST /setup/secrets/key': { keyId: 'k1', key: Buffer.from(keys.publicKey).toString('base64') },
  'PUT /setup/secrets': () => ({ status: 204 }),
  'POST /setup/branch': { branch: 'nexus/setup', files: 2 },
  'POST /setup/pull-request': {
    pullRequest: { number: 24, url: 'https://github.com/acme/tienda-api/pull/24', files: 2 },
    environments: { pre, pro },
  },
  'POST /projects/p1/components': component,
  'GET /setup/components/c1': componentSetup,
};

/** Answers for GitHub, Vercel and Render, and a record of what the screens asked for. */
export class SetupApi {
  readonly requests: { route: string; body: Record<string, unknown> }[] = [];
  private readonly replies = { ...replies };

  static async start(page: Page, changes: Record<string, Reply> = {}) {
    const api = new SetupApi();
    Object.assign(api.replies, changes);
    await page.route(
      /\/api\/(projects|components|connections|setup|vault|links)\b/,
      async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace('/api', '');
        const key = `${request.method()} ${path}`;
        api.requests.push({ route: key, body: request.postDataJSON() ?? {} });
        const reply = api.replies[key];
        if (reply === undefined) return route.fulfill({ status: 404, json: { code: 'notFound' } });
        if (reply === 'pending') return;
        const { status = 200, body } =
          typeof reply === 'function' ? (reply(request) as Answer) : { body: reply };
        await route.fulfill(status === 204 ? { status } : { status, json: body });
      },
    );
    return api;
  }

  answer(route: string, reply: Reply) {
    this.replies[route] = reply;
  }

  sent(route: string) {
    return this.requests.filter((request) => request.route === route).map(({ body }) => body);
  }
}
