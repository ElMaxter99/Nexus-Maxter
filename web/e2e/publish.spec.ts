import type { Route } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const COMMIT = '91fa3bc'.padEnd(40, '0');
const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

const library = (changes: object = {}) => ({
  id: 'botones',
  projectId: 'shop',
  project: { id: 'shop', name: 'Tienda' },
  name: 'botones',
  target: 'npm',
  repository: 'tienda/botones',
  state: { kind: 'readyToPublish', version: '1.0.7' },
  approval: null,
  usesTemplate: true,
  deployments: [],
  environments: [
    {
      name: 'pro',
      branch: 'main',
      url: null,
      deployed: { version: '1.0.6', number: null, commit: COMMIT, title: null, at: null },
      available: { version: '1.0.7', commit: COMMIT },
      state: { kind: 'pending', commits: 3 },
      lastStatus: 'succeeded',
      checkedAt: new Date().toISOString(),
      checkFailure: null,
    },
  ],
  ...changes,
});

const blocking = ['ci', 'version', 'unpublished'];
const plan = (statuses: Record<string, string> = {}, published = '1.0.6') => {
  const names = ['ci', 'version', 'unpublished', 'workflow', 'publisher'];
  const checks = names.map((name) => ({
    name,
    status: statuses[name] ?? 'passed',
    blocking: blocking.includes(name),
  }));
  return {
    kind: 'deploy',
    method: 'workflow',
    candidate: { commit: COMMIT, version: '1.0.7', title: 'Versión 1.0.7' },
    current: { commit: COMMIT, version: published },
    checks,
    ready: checks.every(({ blocking, status }) => !blocking || status === 'passed'),
    changes: null,
    publication: {
      packageName: '@tienda/botones',
      repository: 'tienda/botones',
      workflow: 'publish.yml',
      command: 'npm stage publish',
    },
  };
};

const timed = (name: string, status: string, start = 0, end: number | null = null) => ({
  name,
  status,
  startedAt: status === 'waiting' ? null : secondsAgo(start),
  finishedAt: end === null ? null : secondsAgo(end),
});
const stage = (
  id: string,
  name: string,
  status: string,
  [start, end = null]: [number, (number | null)?] = [0],
  steps: object[] = [],
) => ({ id, ...timed(name, status, start, end), steps });

const preparing = stage(
  '1',
  'Preparar paquete',
  'running',
  [37],
  [
    timed('Descargar código', 'succeeded', 37, 35),
    timed('Instalar dependencias', 'succeeded', 35, 14),
    timed('Pruebas', 'running', 14),
    timed('Compilar', 'waiting'),
  ],
);
const prepared = stage('1', 'Preparar paquete', 'succeeded', [124, 66]);
const approval = (status: string) => stage('npmApproval', 'npmApproval', status, [52]);

const operation = (changes: object = {}) => ({
  id: 'run',
  environment: 'pro',
  kind: 'deploy',
  status: 'running',
  commit: COMMIT,
  version: '1.0.7',
  sourceId: null,
  externalId: '77',
  replacedCommit: COMMIT,
  replacedVersion: '1.0.6',
  stages: [preparing, stage('2', 'Enviar a npm', 'waiting'), approval('waiting')],
  url: 'https://github.com/tienda/botones/actions/runs/77',
  createdAt: secondsAgo(124),
  checkedAt: secondsAgo(1),
  finishedAt: null,
  staleReason: null,
  failure: null,
  component: {
    id: 'botones',
    name: 'botones',
    target: 'npm',
    repository: 'tienda/botones',
    packageName: '@tienda/botones',
  },
  siteUrl: null,
  source: null,
  nextId: null,
  needsApproval: false,
  ...changes,
});
const awaiting = () =>
  operation({
    stages: [prepared, stage('2', 'Enviar a npm', 'succeeded', [66, 52]), approval('running')],
  });

type Answers = Record<string, unknown>;

async function answer({ page }: Nexus, answers: Answers) {
  await page.route(
    (url) => /^\/api\/(components|operations|libraries)/.test(url.pathname),
    async (route: Route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/api', '');
      const found = answers[`${request.method()} ${path}`];
      const body = typeof found === 'function' ? await found(request) : found;
      if (body === undefined) return route.fulfill({ status: 404, json: { code: 'notFound' } });
      if (body?.code) return route.fulfill({ status: body.status ?? 409, json: body });
      return route.fulfill({ json: body });
    },
  );
}

const answers = (changes: Answers = {}): Answers => ({
  'GET /components/botones': library(),
  'GET /components/botones/pending': [
    { commit: COMMIT, title: 'Versión 1.0.7', url: 'https://example.com', createdAt: null },
  ],
  'GET /components/botones/dependents': [],
  'GET /components/botones/operations': { operations: [], autoDeployPaused: false },
  'POST /components/botones/deployments/plan': plan(),
  ...changes,
});

test.beforeEach(async ({ nexus }) => {
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
});

test('publishes a library and follows it until npm has it', async ({ nexus, page }) => {
  const sent: unknown[] = [];
  let current: object = operation({ stages: [approval('waiting')] });
  const api = answers({
    'POST /components/botones/deployments': (request: { postDataJSON(): unknown }) => {
      sent.push(request.postDataJSON());
      return { operationId: 'run' };
    },
    'GET /operations/run': () => current,
  });
  await answer(nexus, api);
  await page.goto('/libraries/botones');
  await expect(page.getByText('El repositorio va por delante de npm')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Publicar 1.0.7' }).click();

  await expect(page.getByText('Versión libre en npm')).toBeVisible();
  await expect(page.getByText('Publicador de confianza')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Publicador en npm' })).toBeHidden();
  const publish = page.getByRole('button', { name: 'Publicar 1.0.7' });
  await expect(publish).toBeDisabled();
  await page.getByLabel('Escribe 1.0.7').fill('1.0.6');
  await expect(publish).toBeDisabled();
  await page.getByLabel('Escribe 1.0.7').fill('1.0.7');
  await nexus.expectAccessible();
  await publish.click();

  await expect(page).toHaveURL(/\/libraries\/botones\/publications\/run$/);
  expect(sent).toEqual([{ environment: 'pro', confirmation: '1.0.7' }]);
  await expect(page.getByRole('button', { name: 'Enviar a npm' })).toBeVisible();
  current = operation();
  await expect(page.getByText('2 de 4')).toBeVisible();
  await nexus.expectAccessible();
  current = awaiting();
  await expect(page.getByRole('heading', { name: '1.0.7 espera tu aprobación' })).toBeVisible();
  await expect(page.getByText('Por aprobar')).toBeVisible();
  await expect(page.locator('.foot').getByRole('button')).toHaveText('Dejar de esperar');
  await nexus.expectAccessible();
  current = operation({ status: 'succeeded', finishedAt: secondsAgo(0) });
  await page.reload();
  await expect(page.getByRole('heading', { name: '1.0.7 en npm' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver en npm' })).toHaveAttribute(
    'href',
    'https://www.npmjs.com/package/@tienda/botones',
  );
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Volver a la librería' }).click();
  await expect(page).toHaveURL(/\/libraries\/botones$/);
});

test('shows what npm needs before the first publication', async ({ nexus, page }) => {
  await answer(
    nexus,
    answers({ 'POST /components/botones/deployments/plan': plan({ publisher: 'none' }) }),
  );
  await page.goto('/libraries/botones/publish');
  await expect(page.getByText('Publicador sin estrenar')).toBeVisible();
  await expect(page.getByText('npm stage publish')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copiar repositorio' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Configurar en npm' })).toHaveAttribute(
    'href',
    'https://www.npmjs.com/package/@tienda/botones/access',
  );
  await expect(page.getByLabel('Escribe 1.0.7')).toBeEnabled();
  await nexus.expectAccessible();
});

test('explains why it cannot publish', async ({ nexus, page }) => {
  const failing = { ci: 'failed', unpublished: 'failed', workflow: 'none' };
  const api = answers({
    'POST /components/botones/deployments/plan': plan(failing, '1.0.7'),
  });
  await answer(nexus, api);
  await page.goto('/libraries/botones/publish');
  await expect(page.getByText('CI con fallos')).toBeVisible();
  await expect(page.getByText('La 1.0.7 ya está en npm')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Actualizar' })).toHaveAttribute(
    'href',
    '/components/botones/workflows',
  );
  await nexus.expectAccessible();

  api['POST /components/botones/deployments/plan'] = plan({ unpublished: 'unknown' });
  await page.getByRole('button', { name: 'Volver a comprobar' }).click();
  await expect(page.getByText('npm no responde')).toBeVisible();

  api['POST /components/botones/deployments/plan'] = { code: 'notSupported', reason: 'workflow' };
  await page.getByRole('button', { name: 'Volver a comprobar' }).click();
  await expect(page.getByRole('heading', { name: 'Sin workflow de publicación' })).toBeVisible();
  await nexus.expectAccessible();
});

test('repeats a publication that npm did not recognise', async ({ nexus, page }) => {
  const sent: unknown[] = [];
  const failed = operation({
    status: 'failed',
    failure: 'publisher',
    finishedAt: secondsAgo(50),
    stages: [prepared, stage('2', 'Enviar a npm', 'failed', [66, 50]), approval('waiting')],
  });
  await answer(
    nexus,
    answers({
      'GET /operations/run': failed,
      'GET /operations/run/log': {
        lines: [
          { text: 'npm notice Publishing to https://registry.npmjs.org/', failed: false },
          { text: 'npm error code ENEEDAUTH', failed: true },
        ],
      },
      'POST /operations/run/retry': (request: { postDataJSON(): unknown }) => {
        sent.push(request.postDataJSON());
        return { operationId: 'again' };
      },
      'GET /operations/again': { ...operation(), id: 'again' },
    }),
  );
  await page.goto('/operations/run');
  await expect(page).toHaveURL(/\/libraries\/botones\/publications\/run$/);
  await expect(page.getByText('npm no reconoce el publicador')).toBeVisible();
  await expect(page.getByText('npm error code ENEEDAUTH')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Repetir' }).click();
  await expect(page).toHaveURL(/publications\/again$/);
  await expect(page.getByText('2 de 4')).toBeVisible();
  expect(sent).toEqual([{ confirmation: '1.0.7' }]);
});

test('stops waiting for npm and goes back to the library', async ({ nexus, page }) => {
  let current: object = awaiting();
  const api = answers({
    'GET /operations/run': () => current,
    'GET /components/botones/operations': { operations: [awaiting()], autoDeployPaused: false },
    'POST /operations/run/cancel': () => {
      current = operation({ status: 'cancelled', finishedAt: secondsAgo(0) });
      api['GET /components/botones/operations'] = { operations: [], autoDeployPaused: false };
      return {};
    },
  });
  await answer(nexus, api);
  await page.goto('/libraries/botones/publish');
  await expect(page).toHaveURL(/publications\/run$/);
  await page.goto('/libraries/botones');
  await expect(page.getByText('1.0.7 espera tu aprobación en npm')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Ver publicación' }).click();
  await page.getByRole('button', { name: 'Dejar de esperar' }).click();
  await expect(page).toHaveURL(/\/libraries\/botones$/);
  await expect(page.getByRole('link', { name: 'Publicar 1.0.7' })).toBeVisible();
});

test('tells the publication of each library', async ({ nexus, page }) => {
  const row = (id: string, publication: object | null, state?: object) => ({
    ...library({ id, name: id, ...(state && { state }) }),
    publication: publication && { id: 'run', version: '1.0.7', ...publication },
  });
  await answer(
    nexus,
    answers({
      'GET /libraries': [
        row('pendiente', null),
        row('en-marcha', { status: 'running', stage: '2' }),
        row('en-npm', { status: 'running', stage: 'npmApproval' }),
        row('con-fallo', { status: 'failed', stage: null }),
        row('fallo-antiguo', { status: 'failed', stage: null, version: '1.0.5' }),
        row('al-dia', { status: 'succeeded', stage: null }, { kind: 'upToDate' }),
      ],
    }),
  );
  await page.goto('/libraries');
  const expected = {
    pendiente: 'Por publicar',
    'en-marcha': 'Publicando',
    'en-npm': 'Por aprobar',
    'con-fallo': 'Fallo',
    'fallo-antiguo': 'Por publicar',
    'al-dia': 'Al día',
  };
  for (const [name, label] of Object.entries(expected)) {
    const place = page.locator('li, tr').filter({ hasText: name, visible: true });
    await expect(place).toContainText(label);
  }
  await nexus.expectAccessible();
});
