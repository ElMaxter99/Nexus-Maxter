import type { Page, Route } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const COMMIT = '4d1c9ae'.padEnd(40, '0');
const at = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
const NAME = '@tienda/precios';

const library = (published: string | null = null) => ({
  id: 'precios',
  projectId: 'shop',
  project: { id: 'shop', name: 'Tienda' },
  name: 'precios',
  target: 'npm',
  package: NAME,
  repository: 'tienda/precios',
  state: { kind: published ? 'upToDate' : 'neverPublished' },
  approval: null,
  usesTemplate: true,
  deployments: [],
  publication: null,
  environments: [
    {
      name: 'pro',
      branch: null,
      url: null,
      deployed: published && { version: published, number: null, commit: COMMIT },
      available: { version: '1.0.0', commit: COMMIT },
      state: { kind: 'neverDeployed' },
      lastStatus: null,
      checkedAt: at(5),
      checkFailure: null,
    },
  ],
});

const plan = (statuses: Record<string, string> = {}) => {
  const checks = ['ci', 'version', 'packageName', 'workflow', 'npmKey'].map((name) => ({
    name,
    status: statuses[name] ?? 'passed',
    blocking: true,
  }));
  return {
    kind: 'deploy',
    method: 'workflow',
    candidate: { commit: COMMIT, version: '1.0.0', title: 'Lee los precios' },
    current: { commit: null, version: null },
    checks,
    ready: checks.every(({ status }) => status === 'passed'),
    changes: null,
    publication: {
      packageName: NAME,
      repository: 'tienda/precios',
      workflow: 'publish.yml',
      command: 'npm stage publish',
    },
  };
};

const stage = (id: string, name: string, status: string, [start, end]: [number, number]) => ({
  id,
  name,
  status,
  startedAt: status === 'waiting' ? null : at(start),
  finishedAt: status === 'waiting' ? null : at(end),
  steps: [],
});

const operation = (status: 'failed' | 'succeeded') => ({
  id: 'run',
  environment: 'pro',
  kind: 'deploy',
  status,
  commit: COMMIT,
  version: '1.0.0',
  sourceId: null,
  externalId: '77',
  replacedCommit: null,
  replacedVersion: null,
  stages: [
    stage('1', 'Preparar paquete', 'succeeded', [72, 14]),
    stage('2', 'Enviar a npm', status, [14, 0]),
    stage('npmApproval', 'npmApproval', status === 'failed' ? 'waiting' : 'succeeded', [0, 0]),
  ],
  url: 'https://github.com/tienda/precios/actions/runs/77',
  createdAt: at(72),
  checkedAt: at(1),
  finishedAt: at(0),
  staleReason: null,
  failure: status === 'failed' ? 'npmKey' : null,
  component: {
    id: 'precios',
    name: 'precios',
    target: 'npm',
    repository: 'tienda/precios',
    packageName: NAME,
  },
  siteUrl: null,
  source: null,
  nextId: null,
  needsApproval: false,
});

type Answers = Record<string, unknown>;

async function answer(page: Page, answers: Answers) {
  await page.route(
    (url) => /^\/api\/(components|operations|libraries|projects|connections)/.test(url.pathname),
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

async function look(page: Page, name: string) {
  const directory = process.env['SCREENSHOTS'];
  if (!directory) return;
  const device = (page.viewportSize()?.width ?? 0) < 768 ? 'movil' : 'escritorio';
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${directory}/${name}-${device}.png` });
}

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).and(page.locator(':visible'));
const link = (page: Page, name: string) =>
  page.getByRole('link', { name, exact: true }).and(page.locator(':visible'));

test.beforeEach(async ({ nexus }: { nexus: Nexus }) => {
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
});

const npmAnswers = {
  'GET /connections': [{ provider: 'npm', account: 'tienda' }],
  'GET /projects/shop': { id: 'shop', name: 'Tienda', telegramAlerts: true, components: [] },
  'GET /connections/npm/packages': [
    { account: 'tienda', packages: ['@tienda/botones', '@tienda/iconos'] },
  ],
};

test('adds a package that npm does not have yet', async ({ nexus, page }) => {
  let release = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let failing = true;
  const sent: unknown[] = [];
  await answer(page, {
    ...npmAnswers,
    'GET /connections/npm/unpublished': async () => {
      await waiting;
      if (failing) return { status: 502, code: 'providerRejected', reason: 'unreachable' };
      return [
        { name: '@tienda/mapas', version: '0.3.0', repository: 'tienda/mapas' },
        { name: NAME, version: '1.0.0', repository: 'tienda/precios' },
      ];
    },
    'POST /projects/shop/components': (request: { postDataJSON: () => unknown }) => {
      sent.push(request.postDataJSON());
      return [{ id: 'precios', name: 'precios' }];
    },
  });
  await page.goto('/projects/shop/libraries/new');
  await expect(page.getByRole('status', { name: 'Buscando en GitHub' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '@tienda/botones' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '1-buscando');

  release();
  await expect(page.getByText('Sin respuesta')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '2-sin-github');
  failing = false;
  await page.getByRole('button', { name: 'Reintentar GitHub' }).click();
  const fresh = page.getByRole('group', { name: 'Sin publicar' });
  await expect(fresh.getByRole('checkbox')).toHaveCount(2);
  await page.getByLabel('Buscar librerías').fill('precios');
  await expect(fresh.getByRole('checkbox')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'En npm' })).toHaveCount(0);
  await page.getByLabel('Buscar librerías').fill('');
  await fresh.getByRole('checkbox', { name: NAME }).check();
  await nexus.expectAccessible();
  await look(page, '3-anadir');
  await button(page, 'Añadir 1').click();
  await expect(page.getByText('1 librería', { exact: true })).toBeVisible();
  expect(sent).toEqual([{ target: 'npm', packages: [NAME], repository: 'tienda/precios' }]);
});

test('publishes the first version once there is a key', async ({ nexus, page }) => {
  let current: string = 'none';
  const sent: unknown[] = [];
  const api: Answers = {
    'GET /libraries': [library()],
    'GET /components/precios': library(),
    'GET /components/precios/pending': [
      { commit: COMMIT, title: 'Lee los precios', url: 'https://example.com', createdAt: at(9e4) },
    ],
    'GET /components/precios/dependents': [],
    'GET /components/precios/operations': { operations: [], autoDeployPaused: false },
    'POST /components/precios/deployments/plan': () => plan({ npmKey: current }),
    'PUT /connections/npm/tienda/key': (request: { postDataJSON: () => { key: string } }) => {
      if (request.postDataJSON().key !== 'npm_buena') {
        return { status: 502, code: 'providerRejected', reason: 'credentials' };
      }
      current = 'passed';
      return {};
    },
    'POST /components/precios/deployments': (request: { postDataJSON: () => unknown }) => {
      sent.push(request.postDataJSON());
      return { operationId: 'run' };
    },
    'GET /operations/run': operation('failed'),
    'GET /operations/run/log': { lines: [] },
  };
  await answer(page, api);
  await page.goto('/libraries');
  const row = page.locator('li, tr').filter({ hasText: 'precios', visible: true });
  await expect(row).toContainText('Sin publicar');
  await expect(row).toContainText('1.0.0');
  await expect(page.getByText('por delante de npm')).toHaveCount(0);
  await nexus.expectAccessible();
  await look(page, '4-librerias');

  await page.goto('/libraries/precios');
  await expect(page.getByRole('heading', { name: 'Cambios' })).toBeVisible();
  await expect(page.getByText('Sin publicar')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '5-libreria');
  await link(page, 'Publicar 1.0.0').click();

  await expect(page.getByText('Primera versión')).toBeVisible();
  await expect(page.getByText('Nombre libre en npm')).toBeVisible();
  await expect(page.getByText('Falta la clave de npm')).toBeVisible();
  await expect(page.getByText('Publicador en npm')).toHaveCount(0);
  await expect(page.getByLabel('Escribe 1.0.0')).toBeDisabled();
  await expect(button(page, 'Publicar 1.0.0')).toBeDisabled();
  await nexus.expectAccessible();
  await look(page, '6-falta-clave');
  await link(page, 'Añadir clave').click();

  await expect(page.getByRole('heading', { name: 'Clave de tienda' })).toBeVisible();
  await expect(page.getByText('@tienda', { exact: true })).toBeVisible();
  await expect(button(page, 'Guardar')).toBeDisabled();
  await nexus.expectAccessible();
  await look(page, '7-clave');
  await page.getByLabel('Clave', { exact: true }).fill('npm_mala');
  await page.keyboard.press('Enter');
  await expect(page.getByText('npm no acepta esta clave')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '8-clave-rechazada');
  await page.getByLabel('Clave', { exact: true }).fill('npm_buena');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Clave guardada')).toBeVisible();

  await expect(page).toHaveURL(/libraries\/precios\/publish$/);
  await page.getByLabel('Escribe 1.0.0').fill('1.0.0');
  await expect(button(page, 'Publicar 1.0.0')).toBeEnabled();
  await look(page, '9-lista');
  await button(page, 'Publicar 1.0.0').click();
  await expect(page.getByText('npm no acepta la clave')).toBeVisible();
  expect(sent).toEqual([{ environment: 'pro', confirmation: '1.0.0' }]);
  await nexus.expectAccessible();
  await look(page, '10-rechazo');
  await link(page, 'Cambiar clave').click();
  await page.getByLabel('Clave', { exact: true }).fill('npm_buena');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/publications\/run$/);

  api['GET /operations/run'] = operation('succeeded');
  api['GET /components/precios'] = library('1.0.0');
  await page.reload();
  await expect(page.getByRole('heading', { name: '1.0.0 en npm' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '11-publicada');
  await link(page, 'Configurar publicador').click();
  await expect(page.getByText('En npm', { exact: true })).toBeVisible();
  await expect(link(page, 'Configurar en npm')).toHaveAttribute(
    'href',
    `https://www.npmjs.com/package/${NAME}/access`,
  );
  await nexus.expectAccessible();
  await look(page, '12-publicador');
});

test('does not publish a name that somebody else has', async ({ nexus, page }) => {
  await answer(page, {
    'GET /components/precios': library(),
    'GET /components/precios/operations': { operations: [], autoDeployPaused: false },
    'POST /components/precios/deployments/plan': plan({ packageName: 'failed' }),
  });
  await page.goto('/libraries/precios/publish');
  await expect(page.getByText('Nombre ocupado en npm')).toBeVisible();
  await expect(button(page, 'Volver a comprobar')).toBeVisible();
  await expect(page.getByLabel('Escribe 1.0.0')).toHaveCount(0);
  await nexus.expectAccessible();
  await look(page, '13-ocupado');
});

test('shows the key of each npm account', async ({ nexus, page }) => {
  const account = (key: object | null) => ({
    libraries: 12,
    npmAccounts: [{ name: 'tienda', libraries: 12, inUse: [], key }],
  });
  const api: Answers = { 'GET /connections/npm': account(null) };
  await answer(page, api);
  await page.goto('/connections/npm');
  await expect(page.getByText('Solo para paquetes nuevos')).toBeVisible();
  await expect(link(page, 'Añadir clave de tienda')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '14-sin-clave');

  api['GET /connections/npm'] = account({ savedAt: at(0), accepted: true });
  await page.reload();
  await expect(page.getByText('Guardada hoy')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '15-con-clave');

  api['GET /connections/npm'] = account({ savedAt: at(0), accepted: false });
  await page.reload();
  await expect(page.getByText('npm no la acepta')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '16-clave-caducada');
  await link(page, 'Cambiar clave de tienda').click();
  await expect(page).toHaveURL(/connections\/npm\/tienda\/key$/);
  await expect(link(page, 'Crear en npm')).toBeVisible();
});
