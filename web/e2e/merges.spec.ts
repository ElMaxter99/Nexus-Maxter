import type { Page, Request, Route } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const COMMIT = 'a81f3c2'.padEnd(40, '0');
const HEAD = '5d20c7e'.padEnd(40, '0');
const NAME = 'feature/avisos-ofertas';
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const environment = (name: 'pre' | 'pro', branch: string) => ({
  name,
  branch,
  workflow: `deploy-${name}.yml`,
  url: null,
  deployed: { version: null, number: null, commit: COMMIT, title: null, at: minutesAgo(90) },
  available: { version: null, commit: COMMIT },
  state: { kind: 'upToDate' },
  lastStatus: 'succeeded',
  checkedAt: new Date().toISOString(),
  checkFailure: null,
});
const component = {
  id: 'api',
  projectId: 'shop',
  project: { id: 'shop', name: 'Tienda' },
  name: 'tienda-api',
  target: 'server',
  repository: 'tienda/api',
  state: { kind: 'upToDate' },
  approval: null,
  usesTemplate: false,
  deployments: [],
  environments: [environment('pre', 'staging'), environment('pro', 'main')],
};
const branch = (name: string, title: string, minutes: number) => ({
  name,
  title,
  createdAt: minutesAgo(minutes),
});
const branches = {
  into: 'staging',
  branches: [
    branch(NAME, 'Avisar cuando empieza una oferta', 5),
    branch('fix/horario-festivos', 'El horario de festivos sale un día tarde', 18),
    branch('feature/mapa-comercios', 'Mapa con los comercios abiertos', 1_400),
  ],
};
const comparison = (changes: object = {}) => ({
  into: 'staging',
  head: HEAD,
  base: COMMIT,
  count: 2,
  commits: ['Avisar cuando empieza una oferta', 'Guardar quién quiere avisos'].map(
    (title, index) => ({
      commit: `${index}${HEAD.slice(1)}`,
      title,
      url: 'https://example.com',
      createdAt: minutesAgo(5 + index),
    }),
  ),
  ...changes,
});
const checks = (changes: object = {}) => ({
  ci: { status: 'passed', jobs: 0, failedJobs: 0, seconds: 250 },
  deploying: null,
  ...changes,
});
const step = (name: string, status: string, start = 0, end: number | null = null) => ({
  id: name,
  name,
  status,
  startedAt: status === 'waiting' ? null : minutesAgo(start),
  finishedAt: end === null ? null : minutesAgo(end),
  steps: [],
});
const operation = (changes: object = {}) => ({
  id: 'deployment',
  environment: 'pre',
  kind: 'deploy',
  method: 'tag',
  status: 'running',
  commit: COMMIT,
  version: null,
  targetId: null,
  sourceId: null,
  externalId: '90',
  replacedCommit: null,
  replacedVersion: null,
  url: 'https://github.com/tienda/api/actions/runs/90',
  checkedAt: new Date().toISOString(),
  staleReason: null,
  failure: null,
  component: { ...component, packageName: null },
  siteUrl: null,
  source: null,
  nextId: null,
  needsApproval: true,
  stages: [step('build', 'running', 1), step('Desplegar en PRE', 'waiting')],
  createdAt: minutesAgo(2),
  finishedAt: null,
  ...changes,
});
const merged = { status: 'merged', commit: COMMIT, operationId: 'deployment', isQueued: false };

type Answers = Record<string, unknown>;

async function answer({ page }: Nexus, changes: Answers = {}) {
  const answers: Answers = {
    'GET /components/api': component,
    'GET /components/api/pending': [],
    'GET /components/api/operations': { operations: [], autoDeployPaused: false },
    'GET /components/api/activity': [],
    'GET /components/api/ci': [],
    'GET /components/api/version': null,
    'GET /components/api/branches': branches,
    'POST /components/api/merges/compare': comparison(),
    'POST /components/api/merges/rehearsal': { conflicts: [], changedFiles: 12 },
    'POST /components/api/merges/checks': checks(),
    'POST /components/api/merges': merged,
    'GET /operations/deployment': operation(),
    ...changes,
  };
  await page.route(
    (url) => /^\/api\/(components|operations)/.test(url.pathname),
    async (route: Route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/api', '');
      const found = answers[`${request.method()} ${path}`];
      const body = typeof found === 'function' ? await found(request) : found;
      if (body === undefined) return route.fulfill({ status: 404, json: { code: 'notFound' } });
      if (body?.code) return route.fulfill({ status: 409, json: body });
      return route.fulfill({ json: body });
    },
  );
  return answers;
}

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true });

async function choose(page: Page, name = NAME) {
  await page.goto('/components/api/merge');
  await page.getByRole('button', { name }).click();
}

test.beforeEach(async ({ nexus }) => {
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
});

test('simulates a branch, merges it and follows it until PRE', async ({ nexus, page }) => {
  const sent: unknown[] = [];
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let current = operation();
  await answer(nexus, {
    'POST /components/api/merges/rehearsal': async (request: Request) => {
      sent.push(request.postDataJSON());
      await held;
      return { conflicts: [], changedFiles: 12 };
    },
    'POST /components/api/merges': (request: Request) => {
      sent.push(request.postDataJSON());
      return merged;
    },
    'GET /operations/deployment': () => current,
  });
  await page.goto('/components/api');
  await expect(page.getByRole('link', { name: 'Mezclar rama' })).toHaveCount(1);
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Mezclar rama' }).click();

  await expect(page).toHaveURL(/\/components\/api\/merge$/);
  await page.getByLabel('Rama', { exact: true }).fill('nada');
  await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible();
  await page.getByLabel('Rama', { exact: true }).fill('Avisos');
  await expect(page.locator('nx-branch-list').getByRole('button')).toHaveCount(1);
  await nexus.expectAccessible();
  await page.getByRole('button', { name: NAME }).click();

  await expect(page.getByText('1 de 3')).toBeVisible();
  await expect(page.getByText('Probando la mezcla')).toBeVisible();
  await expect(button(page, 'Mezclar y desplegar')).toBeDisabled();
  await nexus.expectAccessible();
  release();
  await expect(page.getByText('12 archivos')).toBeVisible();
  await expect(page.getByText('CI en verde')).toBeVisible();
  await expect(page.getByText('4 min 10 s')).toBeVisible();
  await expect(page.getByText('PRE libre')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Entra en staging' })).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Mezclar y desplegar').click();

  await expect(page.getByText('Mezclada en staging')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ha entrado en staging' })).toBeVisible();
  await expect(page.getByText('Compilar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cambiar de rama' })).toHaveCount(0);
  expect(sent).toEqual([
    { head: HEAD, base: COMMIT },
    { branch: NAME, head: HEAD, base: COMMIT },
  ]);
  await nexus.expectAccessible();
  current = operation({ status: 'succeeded', finishedAt: minutesAgo(0) });
  await expect(page.getByText('Ya está en PRE')).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Ver despliegue' }).filter({ visible: true }),
  ).toHaveAttribute('href', '/operations/deployment');
  await nexus.expectAccessible();
});

test('stops at a conflict and simulates again', async ({ nexus, page }) => {
  const answers = await answer(nexus, {
    'POST /components/api/merges/rehearsal': {
      conflicts: ['src/offers/schedule.ts', 'test/offers.test.ts'],
      changedFiles: 4,
    },
  });
  await choose(page);
  await expect(page.getByRole('alert')).toHaveText(`${NAME} choca con staging`);
  await expect(page.getByRole('heading', { name: 'Archivos en conflicto' })).toBeVisible();
  await expect(page.getByText('src/offers/schedule.ts')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Comparar en GitHub' })).toHaveAttribute(
    'href',
    `https://github.com/tienda/api/compare/staging...${NAME}`,
  );
  await expect(button(page, 'Mezclar y desplegar')).toHaveCount(0);
  await nexus.expectAccessible();
  answers['POST /components/api/merges/rehearsal'] = { conflicts: [], changedFiles: 4 };
  await button(page, 'Volver a simular').click();
  await expect(button(page, 'Mezclar y desplegar')).toBeEnabled();
});

test('warns about a failed CI and a busy PRE without getting in the way', async ({
  nexus,
  page,
}) => {
  await answer(nexus, {
    'POST /components/api/merges/checks': checks({
      ci: { status: 'failed', jobs: 8, failedJobs: 2, seconds: null },
      deploying: { version: 'v2.12.0', commit: COMMIT },
    }),
    'POST /components/api/merges': { ...merged, operationId: null, isQueued: true },
  });
  await choose(page);
  await expect(page.getByText('2 de 8 trabajos')).toBeVisible();
  await expect(page.getByText('PRE está desplegando v2.12.0')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Mezclar y desplegar').click();
  await expect(page.getByText('Mezclada en staging')).toBeVisible();
  await expect(page.getByText('Irá después')).toBeVisible();
  await nexus.expectAccessible();
});

test('tells why nothing has been merged', async ({ nexus, page }) => {
  const answers = await answer(nexus, {
    'POST /components/api/merges': { status: 'moved', branch: 'staging' },
  });
  await choose(page);
  await button(page, 'Mezclar y desplegar').click();
  await expect(page.getByRole('alert')).toHaveText('staging ha cambiado. No se ha mezclado nada');
  await expect(page.getByText('Por repetir')).toBeVisible();
  await nexus.expectAccessible();

  answers['POST /components/api/merges'] = { status: 'protected' };
  await button(page, 'Volver a simular').click();
  await button(page, 'Mezclar y desplegar').click();
  await expect(page.getByRole('alert')).toHaveText(
    'GitHub no deja escribir en staging. No se ha mezclado nada',
  );
  await expect(page.getByRole('link', { name: 'Reglas de la rama' })).toBeVisible();

  answers['POST /components/api/merges/compare'] = {
    code: 'providerRejected',
    reason: 'unreachable',
  };
  await button(page, 'Volver a simular').click();
  await expect(page.getByRole('alert')).toHaveText('GitHub no responde');
  await expect(page.getByText('Sin datos')).toHaveCount(2);
  await nexus.expectAccessible();

  answers['POST /components/api/merges/compare'] = comparison({ count: 0, commits: [] });
  await button(page, 'Volver a simular').click();
  await expect(page.getByText(`staging ya tiene todo lo de ${NAME}`)).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Elegir otra rama').click();
  await expect(page.getByLabel('Rama', { exact: true })).toBeVisible();
});

test('tells when PRE could not be deployed', async ({ nexus, page }) => {
  await answer(nexus, {
    'GET /operations/deployment': operation({
      status: 'failed',
      finishedAt: minutesAgo(0),
      stages: [step('build', 'failed', 2, 0), step('Desplegar en PRE', 'skipped')],
    }),
  });
  await choose(page);
  await button(page, 'Mezclar y desplegar').click();
  await expect(page.getByRole('alert')).toHaveText(
    'Mezclada en staging, pero PRE no se ha desplegado',
  );
  await nexus.expectAccessible();
});

test('needs branches to choose from', async ({ nexus, page }) => {
  const answers = await answer(nexus, {
    'GET /components/api/branches': { code: 'providerRejected', reason: 'unreachable' },
  });
  await page.goto('/components/api/merge');
  await expect(page.getByRole('alert')).toHaveText('GitHub no responde');
  await nexus.expectAccessible();
  answers['GET /components/api/branches'] = { into: 'staging', branches: [] };
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('heading', { name: 'No hay más ramas' })).toBeVisible();
  answers['GET /components/api/branches'] = { code: 'notSupported', reason: 'branch' };
  await page.reload();
  await expect(page.getByRole('heading', { name: 'PRE no tiene rama' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Elegir rama' })).toHaveAttribute(
    'href',
    '/components/api/settings',
  );
  await nexus.expectAccessible();
});
