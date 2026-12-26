import type { Route } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const OLD = 'a1'.padEnd(40, '0');
const NEW = 'b2'.padEnd(40, '0');
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const environment = (name: 'pre' | 'pro', deployed: object) => ({
  name,
  url: `https://${name}.example.com`,
  deployed,
  available: { version: 'v1.3.0', commit: NEW },
});
const api = {
  id: 'api',
  name: 'Tienda API',
  target: 'server',
  repository: 'demo/tienda',
  environments: [
    environment('pre', { version: 'v1.3.0', number: 9, commit: NEW }),
    environment('pro', { version: 'v1.2.0', number: 8, commit: OLD }),
  ],
};
const web = {
  ...api,
  id: 'web',
  name: 'Tienda web',
  target: 'vercel',
  environments: [environment('pro', { version: null, number: 48, commit: NEW })],
};

const check = (name: string, status = 'passed') => ({ name, status, blocking: status !== 'none' });
const checks = [check('ci'), check('version'), check('workedInPre'), check('server')];
const notes = {
  features: [
    { title: 'Gestión de pedidos', pullRequest: 12, commit: 'c1' },
    { title: 'Pago con tarjeta', pullRequest: 13, commit: 'c2' },
  ],
  fixes: [{ title: 'Corrige el total', pullRequest: 14, commit: 'c3' }],
  others: [],
  truncated: false,
};
const plan = (changes: object = {}) => ({
  kind: 'deploy',
  method: 'workflow',
  candidate: { commit: NEW, version: 'v1.3.0', title: '' },
  current: { commit: OLD, version: 'v1.2.0' },
  checks,
  ready: true,
  changes: { direction: 'added', notes },
  ...changes,
});
const versions = [
  { ref: 'v1.3.0', version: 'v1.3.0', commit: NEW, title: '' },
  { ref: 'v1.2.0', version: 'v1.2.0', commit: OLD, title: '' },
];

const timed = (name: string, status: string, start = 5, end: number | null = 4) => ({
  name,
  status,
  startedAt: status === 'waiting' ? null : minutesAgo(start),
  finishedAt: end === null || status === 'waiting' ? null : minutesAgo(end),
});
const stage = (id: string, name: string, status: string, steps: object[] = []) => ({
  id,
  ...timed(name, status, 5, status === 'running' ? null : 4),
  steps,
});
const operation = (changes: object = {}) => ({
  id: 'run',
  environment: 'pre',
  kind: 'deploy',
  status: 'running',
  commit: NEW,
  version: 'v1.3.0',
  sourceId: null,
  externalId: '77',
  replacedCommit: OLD,
  replacedVersion: 'v1.2.0',
  stages: [
    stage('1', 'Pruebas', 'succeeded'),
    stage('2', 'Servidor', 'running', [
      timed('Descargar imagen', 'succeeded'),
      timed('Arrancar', 'running', 1, null),
      timed('Cambiar tráfico', 'waiting'),
    ]),
  ],
  url: 'https://github.com/demo/tienda/actions/runs/77',
  createdAt: minutesAgo(7),
  checkedAt: minutesAgo(0),
  finishedAt: null,
  staleReason: null,
  component: { id: 'api', name: 'Tienda API', target: 'server', repository: 'demo/tienda' },
  siteUrl: 'https://pre.example.com',
  source: null,
  nextId: null,
  needsApproval: true,
  ...changes,
});
const waiting = (changes: object = {}) =>
  operation({
    id: 'approval',
    environment: 'pro',
    status: 'waiting',
    sourceId: 'run',
    externalId: null,
    stages: [],
    url: null,
    siteUrl: 'https://pro.example.com',
    source: {
      stages: [stage('1', 'Pruebas', 'succeeded'), stage('2', 'Servidor', 'succeeded')],
      createdAt: minutesAgo(9),
      finishedAt: minutesAgo(1),
    },
    needsApproval: false,
    ...changes,
  });

const version = (number: number, changes: object = {}) => ({
  externalId: `d${number}`,
  number,
  version: `v1.${number}.0`,
  commit: String(number).padEnd(40, '0'),
  title: '',
  url: null,
  createdAt: minutesAgo((9 - number) * 1440 + 5),
  active: number === 8,
  expired: false,
  returnMethod: number === 8 ? null : 'workflow',
  notes,
  ...changes,
});

type Answers = Record<string, unknown>;

async function answer({ page }: Nexus, answers: Answers) {
  await page.route(
    (url) => /^\/api\/(components|operations)\//.test(url.pathname),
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

const component: Answers = {
  'GET /components/api': api,
  'GET /components/web': web,
  'GET /components/api/operations': { operations: [], autoDeployPaused: false },
  'GET /components/api/deployments/versions': versions,
  'POST /components/api/deployments/plan': plan(),
};

test.beforeEach(async ({ nexus }) => {
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
});

test('deploys to PRO after typing it', async ({ nexus, page, isMobile }) => {
  const sent: unknown[] = [];
  await answer(nexus, {
    ...component,
    'POST /components/api/deployments': (request: { postDataJSON(): unknown }) => {
      sent.push(request.postDataJSON());
      return { operationId: 'run' };
    },
    'GET /operations/run': operation(),
  });
  await page.goto('/components/api/deploy?environment=pro');
  await expect(page.getByText('Servidor conectado')).toBeVisible();
  await expect(page.getByLabel('Versión')).toHaveValue('v1.3.0');
  await nexus.expectAccessible();

  const launch = page.getByRole('button', { name: 'Desplegar en PRO' });
  if (isMobile) await launch.click();
  const form = isMobile ? page.getByRole('dialog') : page;
  const confirm = form.getByRole('button', { name: 'Desplegar en PRO' });
  await expect(confirm).toBeDisabled();
  await form.getByLabel('Escribe PRO').fill('PRO');
  await nexus.expectAccessible();
  await confirm.click();
  await expect(page).toHaveURL(/\/operations\/run$/);
  expect(sent).toEqual([{ environment: 'pro', ref: 'v1.3.0', confirmation: 'PRO' }]);
});

const blocked: [string, Answers, string, string | RegExp][] = [
  [
    'CI on its way',
    { checks: [check('ci', 'running'), ...checks.slice(1)], ready: false },
    'CI en curso',
    'Desplegar en PRO',
  ],
  [
    'an untested version',
    { checks: [check('ci', 'none'), check('workedInPre', 'failed')], ready: false },
    'Sin probar en PRE',
    'Volver a comprobar',
  ],
];
for (const [name, changes, text, button] of blocked) {
  test(`does not deploy with ${name}`, async ({ nexus, page }) => {
    await answer(nexus, { ...component, 'POST /components/api/deployments/plan': plan(changes) });
    await page.goto('/components/api/deploy?environment=pro');
    await expect(page.getByText(text)).toBeVisible();
    const action = page.getByRole('button', { name: button });
    if (button === 'Desplegar en PRO') await expect(action).toBeDisabled();
    else await expect(action).toBeEnabled();
    await nexus.expectAccessible();
  });
}

test('explains why it cannot deploy', async ({ nexus, page }) => {
  const answers: Answers = {
    ...component,
    'GET /components/api/operations': {
      operations: [{ ...operation(), environment: 'pro', version: 'v1.2.9' }],
      autoDeployPaused: false,
    },
  };
  await answer(nexus, answers);
  await page.goto('/components/api/deploy?environment=pro');
  await expect(page.getByText('v1.2.9 se está desplegando')).toBeVisible();
  await nexus.expectAccessible();

  answers['GET /components/api/operations'] = component['GET /components/api/operations'];
  answers['POST /components/api/deployments/plan'] = {
    code: 'providerRejected',
    reason: 'unreachable',
    status: 502,
  };
  await page.reload();
  await expect(page.getByText('GitHub no responde')).toBeVisible();
  await expect(page.getByText('CI sin comprobar')).toBeVisible();
  await nexus.expectAccessible();
  answers['POST /components/api/deployments/plan'] = plan();
  await page.getByRole('button', { name: 'Volver a comprobar' }).click();
  await expect(page.getByText('CI en verde')).toBeVisible();

  answers['POST /components/api/deployments/plan'] = { code: 'notSupported', reason: 'workflow' };
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sin workflow de PRO' })).toBeVisible();
  await nexus.expectAccessible();
  answers['GET /components/api/deployments/versions'] = [];
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sin versiones' })).toBeVisible();
});

test('follows PRE, asks for approval and reaches PRO', async ({ nexus, page }) => {
  let approved = false;
  const answers: Answers = {
    ...component,
    'GET /operations/run': operation(),
    'GET /operations/approval': () =>
      approved
        ? waiting({
            status: 'succeeded',
            externalId: '78',
            finishedAt: minutesAgo(0),
            stages: [stage('1', 'Servidor PRO', 'succeeded', [timed('Arrancar', 'succeeded')])],
          })
        : waiting(),
    'POST /operations/approval/approve': () => {
      approved = true;
      return {};
    },
  };
  await answer(nexus, answers);
  await page.goto('/operations/run');
  await expect(page.getByText('Descargar imagen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobación' })).toBeDisabled();
  await nexus.expectAccessible();

  answers['GET /operations/run'] = operation({ staleReason: 'unreachable' });
  await expect(page.getByText(/GitHub no responde desde las/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
  await nexus.expectAccessible();

  answers['GET /operations/run'] = operation({ status: 'succeeded', nextId: 'approval' });
  await expect(page).toHaveURL(/\/operations\/approval$/);
  await expect(page.getByText('Por aprobar')).toBeVisible();
  await expect(page.getByText('3 cambios')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('button', { name: 'Aprobar para PRO' }).click();
  await page.getByLabel('Escribe PRO').fill('PRO');
  await page.getByRole('dialog').getByRole('button', { name: 'Desplegar en PRO' }).click();
  await expect(page.getByRole('link', { name: 'Ver en PRO' })).toBeVisible();
  await nexus.expectAccessible();
});

test('shows the soldier that matches the deployment', async ({ nexus, page }) => {
  const soldier = page.locator('nx-soldier');
  const answers: Record<string, unknown> = { ...component, 'GET /operations/run': operation() };
  await answer(nexus, answers);
  await page.goto('/operations/run');
  await expect(soldier).toHaveAttribute('data-mood', 'working');
  answers['GET /operations/run'] = operation({ status: 'failed' });
  await expect(soldier).toHaveAttribute('data-mood', 'failed');
  await nexus.expectAccessible();
  answers['GET /operations/run'] = operation({ status: 'succeeded' });
  await page.reload();
  await expect(soldier).toHaveAttribute('data-mood', 'succeeded');
  await nexus.expectAccessible();
  answers['GET /operations/run'] = operation({ status: 'cancelled' });
  await page.reload();
  await expect(page.getByText('Cancelado')).toBeVisible();
  await expect(soldier).toHaveCount(0);
});

test('rejects an approval', async ({ nexus, page }) => {
  let rejected = false;
  await answer(nexus, {
    ...component,
    'POST /components/api/deployments/plan': plan({
      checks: [check('ci'), check('server', 'failed')],
      ready: false,
    }),
    'GET /operations/approval': () => waiting(rejected ? { status: 'rejected' } : {}),
    'POST /operations/approval/reject': () => {
      rejected = true;
      return {};
    },
  });
  await page.goto('/operations/approval');
  await expect(page.getByText('Servidor sin conexión')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Volver a comprobar' })).toBeEnabled();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Rechazar' }).click();
  await expect(page.getByText('Rechazado')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Desplegar en PRO' })).toBeVisible();
  await nexus.expectAccessible();
});

test('shows the log of what failed and repeats it', async ({ nexus, page }) => {
  let lines: object[] | null = [
    { text: 'npm test', failed: false },
    { text: 'not ok 413 - total del pedido', failed: true },
  ];
  await answer(nexus, {
    'GET /operations/run': () =>
      operation({
        status: 'failed',
        finishedAt: minutesAgo(1),
        stages: [stage('1', 'Compilar', 'succeeded'), stage('2', 'Pruebas', 'failed')],
      }),
    'GET /operations/run/log': () => ({ lines }),
    'POST /operations/run/retry': { operationId: 'again' },
    'GET /operations/again': operation({
      id: 'again',
      status: 'cancelled',
      finishedAt: minutesAgo(1),
      stages: [stage('1', 'Compilar', 'succeeded'), stage('2', 'Pruebas', 'skipped')],
    }),
  });
  await page.goto('/operations/run');
  await expect(page.getByText('not ok 413 - total del pedido')).toBeVisible();
  await nexus.expectAccessible();
  lines = null;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Registro no disponible' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Repetir fallidas' }).click();
  await expect(page.getByText('Cancelado')).toBeVisible();
  await nexus.expectAccessible();
});

test('finds a feature in the history and goes back to its version', async ({ nexus, page }) => {
  let done = false;
  await answer(nexus, {
    ...component,
    'GET /components/api/history': (request: { url(): string }) => {
      const search = new URL(request.url()).searchParams.get('search');
      const found = [version(8), version(7), version(6, { notes: null })];
      return {
        versions: search === 'gestion' ? found.slice(1, 2) : search ? [] : found,
        next: null,
        incomplete: false,
        failure: null,
      };
    },
    'GET /components/api/history/pro/7': {
      ...version(7),
      failure: null,
      changesUrl: 'https://github.com/demo/tienda/compare/a...b',
    },
    'POST /components/api/deployments/plan': plan({
      kind: 'rollback',
      candidate: { commit: OLD, version: 'v1.7.0', title: '' },
      checks: [check('version'), check('server')],
      changes: { direction: 'removed', notes },
    }),
    'POST /components/api/deployments': { operationId: 'run' },
    'GET /operations/run': () =>
      operation({ environment: 'pro', kind: 'rollback', status: done ? 'succeeded' : 'running' }),
  });
  await page.goto('/components/api/history?environment=pro');
  await expect(page.getByRole('link', { name: 'v1.8.0' }).last()).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Buscar').fill('nada');
  await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Borrar búsqueda' }).click();
  await page.getByLabel('Buscar').fill('gestion');
  await expect(page.locator('mark:visible')).toHaveText('Gestión');
  await expect(page.getByRole('link', { name: 'v1.8.0' })).toHaveCount(0);

  await page.getByRole('link', { name: 'v1.7.0' }).click();
  await expect(page.getByRole('heading', { name: 'Arreglos' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Volver a esta versión' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Se quita')).toBeVisible();
  await expect(sheet.getByText('La base de datos no cambia')).toBeVisible();
  await sheet.getByLabel('Escribe PRO').fill('PRO');
  await nexus.expectAccessible();
  await sheet.getByRole('button', { name: 'Volver a esta versión' }).click();
  await expect(sheet.getByRole('heading', { name: 'Volviendo a v1.7.0' })).toBeVisible();
  await nexus.expectAccessible();
  done = true;
  await expect(page.getByText('PRO vuelve a v1.7.0')).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

test('does not deploy from a sheet left open when the connection goes', async ({
  nexus,
  page,
  context,
}) => {
  const sent: unknown[] = [];
  await answer(nexus, {
    ...component,
    'GET /components/api/history': {
      versions: [version(8), version(7)],
      next: null,
      incomplete: false,
      failure: null,
    },
    'POST /components/api/deployments/plan': plan({ kind: 'rollback' }),
    'POST /components/api/deployments': (request: { postDataJSON(): unknown }) => {
      sent.push(request.postDataJSON());
      return { operationId: 'run' };
    },
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/components/api/history?environment=pro');
  await page.getByRole('button', { name: 'Volver a esta versión' }).click();
  const sheet = page.getByRole('dialog');
  const launch = sheet.getByRole('button', { name: 'Volver a esta versión' });
  await sheet.getByLabel('Escribe PRO').fill('PRO');
  await expect(launch).toBeEnabled();

  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(launch).toHaveAttribute('aria-disabled', 'true');
  await sheet.getByLabel('Escribe PRO').press('Enter');
  await nexus.expectAccessible();
  expect(sent).toEqual([]);
});

test('refreshes the history when a return ends before its sheet is closed', async ({
  nexus,
  page,
}) => {
  let reads = 0;
  await answer(nexus, {
    ...component,
    'GET /components/api': () => {
      reads++;
      return api;
    },
    'GET /components/api/history': {
      versions: [version(8), version(7)],
      next: null,
      incomplete: false,
      failure: null,
    },
    'POST /components/api/deployments/plan': plan({ kind: 'rollback' }),
    'POST /components/api/deployments': { operationId: 'run' },
    'GET /operations/run': operation({ environment: 'pro', kind: 'rollback' }),
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/components/api/history?environment=pro');
  await page.getByRole('button', { name: 'Volver a esta versión' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Escribe PRO').fill('PRO');
  await sheet.getByRole('button', { name: 'Volver a esta versión' }).click();
  await expect(sheet.getByRole('progressbar')).toBeVisible();
  const before = reads;
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => reads).toBeGreaterThan(before);
});

test('compiles when Vercel refuses the instant return', async ({ nexus, page }) => {
  const sent: object[] = [];
  await answer(nexus, {
    ...component,
    'GET /components/web/history/pro/47': {
      ...version(47, { version: null, returnMethod: 'instant' }),
      failure: null,
      changesUrl: 'https://github.com/demo/tienda/compare/a...b',
    },
    'POST /components/web/deployments/plan': plan({ checks: [] }),
    'POST /components/web/deployments': (request: { postDataJSON(): object }) => {
      sent.push(request.postDataJSON());
      return sent.length === 1
        ? { code: 'providerRejected', reason: 'plan', status: 502 }
        : { operationId: 'run' };
    },
    'GET /operations/run': operation({
      environment: 'pro',
      status: 'failed',
      stages: [stage('build', 'build', 'failed')],
    }),
  });
  await page.goto('/components/web/history/pro/47');
  await expect(page.getByRole('heading', { name: 'Tienda web · N.º 47' })).toBeVisible();
  await page.getByRole('button', { name: 'Volver a esta versión' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Volver a la n.º 47' })).toBeVisible();
  await sheet.getByLabel('Escribe PRO').fill('PRO');
  await sheet.getByRole('button', { name: 'Volver a esta versión' }).click();
  await expect(sheet.getByText('Vercel no permite la vuelta instantánea')).toBeVisible();
  await nexus.expectAccessible();
  await sheet.getByRole('button', { name: 'Compilar y desplegar' }).click();
  await sheet.getByLabel('Escribe PRO').fill('PRO');
  await sheet.getByRole('button', { name: 'Compilar y desplegar' }).click();
  await expect(sheet.getByText('N.º 47 no compila')).toBeVisible();
  await nexus.expectAccessible();
  expect(sent[1]).toMatchObject({ returnTo: 'd47', rebuild: true, confirmation: 'PRO' });
});

test('keeps searching until every version is read', async ({ nexus, page }) => {
  let rounds = 0;
  await answer(nexus, {
    ...component,
    'GET /components/api/history': () => {
      rounds++;
      const incomplete = rounds < 20;
      return { versions: incomplete ? [] : [version(7)], next: null, incomplete, failure: null };
    },
  });
  await page.goto('/components/api/history?environment=pro');
  await expect(page.getByRole('link', { name: 'v1.7.0' })).toBeVisible();
  expect(rounds).toBe(20);
});
