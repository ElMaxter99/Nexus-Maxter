import type { Page, Request, Route } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const COMMIT = '409e431'.padEnd(40, '0');
const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

const environment = (name: 'pre' | 'pro', branch: string, version: string | null) => ({
  name,
  branch,
  workflow: `deploy-${name}.yml`,
  url: null,
  deployed: { version, number: null, commit: COMMIT, title: null, at: secondsAgo(90_000) },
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
  environments: [environment('pre', 'staging', null), environment('pro', 'main', 'v1.2.0')],
};
const execution = {
  id: 'run',
  environment: 'pro',
  kind: 'deploy',
  status: 'succeeded',
  commit: COMMIT,
  version: 'v1.2.0',
  stages: [],
  createdAt: secondsAgo(90_000),
  finishedAt: secondsAgo(89_900),
};
const next = (changes: object = {}) => ({
  source: 'develop',
  latest: 'v1.2.0',
  tag: 'v1.3.0',
  commits: ['Buscar por zona', 'Versión 1.3.0'].map((title, index) => ({
    commit: `${index}${COMMIT.slice(1)}`,
    title,
    url: 'https://example.com',
    createdAt: secondsAgo(4_000),
  })),
  ...changes,
});

const merge = (from: string, into: string, status = 'waiting', changes = 0) => ({
  from,
  into,
  status,
  changes,
  files: [] as string[],
});
const rehearsed = [
  merge('develop', 'main', 'merged', 2),
  merge('main', 'develop', 'current'),
  merge('main', 'staging', 'merged', 9),
];
const checks = (statuses: Record<string, string> = {}) =>
  ['package', 'tag', 'ci', 'tagWorkflow'].map((name) => ({
    name,
    status: statuses[name] ?? 'passed',
    blocking: name !== 'package',
  }));
const note = (title: string, pullRequest: number) => ({ title, pullRequest, commit: 'c1' });
const notes = {
  features: [note('Mapa con los precios de cada zona', 41), note('Abiertas ahora', 43)],
  fixes: [
    note('El precio sale vacío en Ceuta', 38),
    note('Las tildes no encuentran nada', 40),
    note('El horario de festivos va un día tarde', 42),
  ],
  others: [note('Actualizar Fastify', 39), note('Guardar en caché al Ministerio', 44)],
  truncated: false,
};
const changelog = {
  path: 'CHANGELOG.md',
  text: '## [v1.3.0] - 2026-12-29\n### Feat\n- feat(map): precios por provincia- #41',
};
const entryCheck = (status: string) => ({
  name: 'changelog',
  status,
  blocking: status === 'unknown',
});
const version = (changes: object = {}) => ({
  id: 'next',
  tag: 'v1.3.0',
  previousTag: 'v1.2.0',
  target: 'main',
  status: 'ready',
  refusal: null,
  checks: checks(),
  merges: rehearsed,
  notes,
  changelog,
  checkedCommit: COMMIT,
  commit: COMMIT,
  canDeployPre: true,
  createdAt: secondsAgo(192),
  rehearsedAt: secondsAgo(183),
  startedAt: secondsAgo(170),
  finishedAt: secondsAgo(167),
  component: { id: 'api', name: 'tienda-api', target: 'server', repository: 'tienda/api' },
  operation: null,
  choices: null,
  ...changes,
});
const rehearsal = (done: number, changes: object = {}) =>
  version({
    status: 'rehearsing',
    merges: rehearsed.map((one, index) => (index < done ? one : merge(one.from, one.into))),
    rehearsedAt: null,
    startedAt: null,
    finishedAt: null,
    ...changes,
  });

const step = (name: string, status: string, start = 0, end: number | null = null) => ({
  name,
  status,
  startedAt: status === 'waiting' ? null : secondsAgo(start),
  finishedAt: end === null ? null : secondsAgo(end),
});
const deployment = (changes: object = {}) => ({
  ...execution,
  id: 'deployment',
  method: 'tag',
  targetId: 'next',
  status: 'running',
  version: 'v1.3.0',
  sourceId: null,
  externalId: '90',
  replacedCommit: COMMIT,
  replacedVersion: 'v1.2.0',
  url: 'https://github.com/tienda/api/actions/runs/90',
  createdAt: secondsAgo(170),
  checkedAt: secondsAgo(1),
  finishedAt: null,
  staleReason: null,
  failure: null,
  component: {
    id: 'api',
    name: 'tienda-api',
    target: 'server',
    repository: 'tienda/api',
    packageName: null,
  },
  siteUrl: null,
  source: null,
  nextId: null,
  needsApproval: false,
  stages: [
    { id: '1', ...step('Compilar imagen', 'succeeded', 160, 45), steps: [] },
    {
      id: '2',
      ...step('Desplegar en PRO', 'running', 45),
      steps: [
        step('Descargar imagen', 'succeeded', 45, 23),
        step('Comprobar salud', 'running', 9),
        step('Cambiar tráfico', 'waiting'),
      ],
    },
  ],
  ...changes,
});
const deploying = (changes: object = {}) =>
  version({ status: 'created', operation: deployment(changes) });

const settings = {
  settings: {
    source: 'develop',
    target: 'main',
    align: ['develop', 'staging'],
    manifest: 'package.json',
    workflow: 'deploy-pro.yml',
    changelog: true,
  },
  saved: true,
  branches: ['main', 'develop', 'staging', 'demo'],
  manifests: ['package.json'],
  workflows: ['deploy-pro.yml'],
};

const checksOf = (page: Page) => page.locator('.checks-card > details > summary');

type Answers = Record<string, unknown>;

async function answer({ page }: Nexus, changes: Answers = {}) {
  const answers: Answers = {
    'GET /components/api': component,
    'GET /components/api/pending': [],
    'GET /components/api/operations': { operations: [execution], autoDeployPaused: false },
    'GET /components/api/activity': [],
    'GET /components/api/ci': [],
    'GET /components/api/version': next(),
    'GET /components/api/version/awaited': null,
    'GET /components/api/version/summary': settings.settings,
    'GET /components/api/version/settings': settings,
    ...changes,
  };
  await page.route(
    (url) => /^\/api\/(components|operations|versions)/.test(url.pathname),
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

test.beforeEach(async ({ nexus }) => {
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
});

test('rehearses a version, creates it and follows it until PRO', async ({ nexus, page }) => {
  const sent: unknown[] = [];
  let done = 0;
  let isHeld = true;
  let current: object = deploying({ stages: [], externalId: null });
  await answer(nexus, {
    'POST /components/api/version/rehearsals': () => rehearsal(0),
    'POST /versions/next/advance': async () => {
      while (isHeld && done === 1) await new Promise((resolve) => setTimeout(resolve, 50));
      done += 1;
      return done < 3 ? rehearsal(done) : version();
    },
    'POST /versions/next/create': (request: Request) => {
      sent.push(request.postDataJSON());
      return current;
    },
    'GET /versions/next': () => current,
  });
  await page.goto('/components/api');
  await expect(page.getByText('Libre', { exact: true })).toBeVisible();
  await expect(page.getByText('v1.3.0 lista')).toBeVisible();
  await expect(page.getByRole('heading', { name: '2 cambios sin versión' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Desplegar' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Historial' })).toHaveCount(2);
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Crear v1.3.0' }).filter({ visible: true }).click();

  await expect(page.getByText('5 de 7')).toBeVisible();
  await expect(page.getByText('Probando')).toBeVisible();
  await nexus.expectAccessible();
  isHeld = false;
  await expect(page.getByText('9 commits')).toBeVisible();
  await expect(checksOf(page)).toContainText('Todo en verde');
  await checksOf(page).click();
  await expect(page.getByText('Versión 1.3.0 en package.json')).toBeVisible();
  const create = page.getByRole('button', { name: 'Crear v1.3.0' }).filter({ visible: true });
  await expect(create).toBeDisabled();
  await page.getByRole('switch', { name: 'Desplegar también en PRE' }).click();
  await page.getByLabel('Escribe PRO').fill('PRO');
  await nexus.expectAccessible();
  await create.click();

  await expect(page).toHaveURL(/\/components\/api\/versions\/next$/);
  expect(sent).toEqual([{ confirmation: 'PRO', deployPre: true }]);
  await expect(page.getByRole('button', { name: 'Desplegar en PRO' })).toBeVisible();
  current = deploying();
  await expect(page.getByText('1 de 3')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Alinear ramas y crear tag' }).click();
  await expect(page.getByText('409e431')).toBeVisible();
  current = deploying({ status: 'succeeded', finishedAt: secondsAgo(0) });
  await expect(page.getByRole('heading', { name: 'v1.3.0 en PRO' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver en GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/tienda/api/releases/tag/v1.3.0',
  );
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Volver al componente' }).click();
  await expect(page).toHaveURL(/\/components\/api$/);
});

const ciJob = (...[name, status, from, to]: Parameters<typeof step>) => ({
  ...step(name, status, from, to),
  id: name,
  isCut: false,
  isRetryable: status === 'failed',
  steps: [],
  jobs: [],
  url: null,
});
const ciRun = (changes: object = {}) => ({
  id: COMMIT,
  title: 'Precios por provincia',
  branch: 'develop',
  commit: COMMIT,
  status: 'running',
  startedAt: secondsAgo(130),
  finishedAt: null,
  url: `https://github.com/tienda/api/commit/${COMMIT}/checks`,
  isCuttable: true,
  jobs: [
    ciJob('Lint', 'succeeded', 130, 82),
    ciJob('Tests', 'running', 130),
    ciJob('Build', 'waiting'),
  ],
  ...changes,
});
const usualCi = { total: 480, jobs: { Lint: 60, Tests: 360, Build: 120 }, steps: {} };
const CI = '/components/api/version/ci';

test('follows the CI of a project, cuts it and repeats it', async ({ nexus, page }) => {
  test.slow();
  const waiting = version({ checks: checks({ ci: 'running' }) });
  const answers = await answer(nexus, {
    'POST /components/api/version/rehearsals': waiting,
    'POST /versions/next/advance': waiting,
    [`GET ${CI}`]: { current: ciRun(), others: [] },
    [`GET ${CI}/usual`]: usualCi,
    [`POST ${CI}/${COMMIT}/cancel`]: { code: 'providerRejected' },
    [`POST ${CI}/${COMMIT}/retry`]: {},
  });
  await page.goto('/components/api/versions/new');
  await expect(checksOf(page)).toContainText('CI en curso · 1 de 3 trabajos');
  await checksOf(page).click();
  await expect(page.getByText('Precios por provincia')).toBeVisible();
  await expect(page.getByText('Quedan unos 6 min')).toBeVisible();
  await expect(page.getByText(/^2 min \d+ s de 6 min$/)).toBeVisible();
  const waits = page
    .getByRole('button', { name: 'Crear v1.3.0 al pasar la CI' })
    .filter({ visible: true });
  await expect(waits).toBeDisabled();
  await nexus.expectAccessible();

  const dialog = page.getByRole('dialog', { name: '¿Cortar la CI de develop?' });
  const cut = async () => {
    await page.getByRole('button', { name: 'Cortar CI' }).click();
    await expect(dialog).toContainText('Sin ella en verde no se puede crear v1.3.0');
    await dialog.getByRole('button', { name: 'Cortar CI' }).click();
  };
  await cut();
  await expect(page.getByText('GitHub no ha cortado la CI')).toBeVisible();

  answers[`POST ${CI}/${COMMIT}/cancel`] = {};
  await cut();
  await expect(page.getByRole('button', { name: 'Cortando' })).toBeDisabled();
  answers['POST /versions/next/advance'] = version({ checks: checks({ ci: 'failed' }) });
  const ended = { status: 'cancelled', finishedAt: secondsAgo(0), jobs: [] };
  answers[`GET ${CI}`] = { current: ciRun(ended), others: [] };
  await expect(checksOf(page)).toContainText('CI cortada');
  const again = page.getByRole('button', { name: 'Volver a ensayar' }).filter({ visible: true });
  await expect(again).toBeEnabled();
  await nexus.expectAccessible();

  await page.getByRole('button', { name: 'Repetir todo' }).click();
  answers['POST /versions/next/advance'] = waiting;
  const queued = { status: 'queued', startedAt: secondsAgo(0), jobs: [] };
  answers[`GET ${CI}`] = { current: ciRun(queued), others: [] };
  await expect(checksOf(page)).toContainText('CI en cola');
  await expect(page.getByText('Suele tardar 8 min')).toBeVisible();
  await expect(waits).toBeDisabled();

  answers['POST /versions/next/advance'] = version();
  answers[`GET ${CI}`] = {
    current: ciRun({ status: 'passed', finishedAt: secondsAgo(0) }),
    others: [],
  };
  await expect(checksOf(page)).toContainText('Todo en verde', { timeout: 20_000 });
  await expect(page.getByLabel('Escribe PRO')).toBeEnabled();
});

test('repeats the jobs that failed in several workflows', async ({ nexus, page }) => {
  const failed = version({ checks: checks({ ci: 'failed' }) });
  const jobs = [
    {
      ...ciJob('CI', 'failed', 320, 0),
      isRetryable: false,
      jobs: [ciJob('Lint', 'succeeded', 320, 272), ciJob('Tests', 'failed', 255, 0)],
    },
    { ...ciJob('Seguridad', 'succeeded', 320, 228), isRetryable: false },
    {
      ...ciJob('SonarCloud', 'failed', 320, 250),
      isRetryable: false,
      url: 'https://sonarcloud.io/project',
    },
  ];
  const ended = { status: 'failed', startedAt: secondsAgo(320), finishedAt: secondsAgo(0) };
  const requests: string[] = [];
  const accept = (request: Request) => {
    requests.push([request.url().split('/ci/')[1], request.postData()].filter(Boolean).join(' '));
    return {};
  };
  const answers = await answer(nexus, {
    'POST /components/api/version/rehearsals': failed,
    'POST /versions/next/advance': failed,
    [`GET ${CI}`]: { current: ciRun({ ...ended, jobs }), others: [] },
    [`GET ${CI}/usual`]: { total: null, jobs: {}, steps: {} },
    [`POST ${CI}/${COMMIT}/jobs/Tests/retry`]: accept,
    [`POST ${CI}/${COMMIT}/retry`]: accept,
  });
  await page.goto('/components/api/versions/new');
  const workflows = page.getByRole('list', { name: 'Workflows' }).locator('> li');
  await expect(workflows).toHaveText([/CI/, /SonarCloud/, /Seguridad/]);
  await expect(page.getByRole('list', { name: 'Trabajos de CI' })).toContainText('Tests');
  await expect(page.getByRole('link', { name: 'Ver SonarCloud' })).toHaveAttribute(
    'href',
    'https://sonarcloud.io/project',
  );
  await expect(page.getByRole('button', { name: /trabajos$/ })).toBeHidden();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Repetir Tests' }).click();
  await expect.poll(() => requests).toEqual([`${COMMIT}/jobs/Tests/retry`]);

  const both = [ciJob('Lint', 'failed', 320, 272), ciJob('Tests', 'failed', 255, 0)];
  answers[`GET ${CI}`] = { current: ciRun({ ...ended, jobs: both }), others: [] };
  await page.reload();
  await page.getByRole('button', { name: 'Repetir 2 trabajos' }).click();
  await expect.poll(() => requests.at(-1)).toBe(`${COMMIT}/retry {"scope":"unfinished"}`);
  await nexus.expectAccessible();
});

test('cuts a CI that the version of a project does not need', async ({ nexus, page }) => {
  const other = '7'.repeat(40);
  const waiting = version({ checks: checks({ ci: 'running' }) });
  const external = ciRun({ isCuttable: false, title: '', branch: null });
  const answers = await answer(nexus, {
    'POST /components/api/version/rehearsals': waiting,
    'POST /versions/next/advance': waiting,
    [`GET ${CI}`]: {
      current: external,
      others: [ciRun({ id: other, title: 'Buscador de municipios', branch: 'fix/municipios' })],
    },
    [`GET ${CI}/usual`]: { total: null, jobs: {}, steps: {} },
    [`POST ${CI}/${other}/cancel`]: {},
  });
  await page.goto('/components/api/versions/new');
  await expect(page.getByRole('heading', { name: 'Otras CI en marcha' })).toBeVisible();
  await expect(page.getByText('fix/municipios')).toBeVisible();
  await checksOf(page).click();
  await expect(
    page.locator('nx-ci-status').getByRole('link', { name: 'Ver en GitHub' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cortar CI' })).toBeHidden();
  await expect(page.getByRole('progressbar', { name: 'Progreso de la CI' })).toBeHidden();
  await nexus.expectAccessible();
  answers[`GET ${CI}`] = { current: external, others: [] };
  await page.getByRole('button', { name: 'Cortar la CI de Buscador de municipios' }).click();
  await expect(page.getByText('Cortada')).toBeVisible();
});

const awaited = (changes: object = {}) => ({
  versionId: 'next',
  tag: 'v1.3.0',
  commit: COMMIT,
  deployPre: true,
  status: 'waiting',
  reason: null,
  createdAt: new Date().toISOString(),
  ...changes,
});
const AWAITED = '/components/api/version/awaited';

test('leaves a version to be created when the CI passes', async ({ nexus, page }) => {
  test.slow();
  const waiting = version({ checks: checks({ ci: 'running' }) });
  const sent: unknown[] = [];
  const answers = await answer(nexus, {
    'POST /components/api/version/rehearsals': waiting,
    'POST /versions/next/advance': waiting,
    [`GET ${CI}`]: { current: ciRun(), others: [] },
    [`GET ${CI}/usual`]: usualCi,
    'POST /versions/next/await': { code: 'providerRejected' },
    [`DELETE ${AWAITED}`]: () => {
      answers[`GET ${AWAITED}`] = null;
      return {};
    },
  });
  await page.goto('/components/api/versions/new');
  const button = page
    .getByRole('button', { name: 'Crear v1.3.0 al pasar la CI' })
    .filter({ visible: true });
  await expect(button).toBeDisabled();
  await page.getByRole('switch', { name: 'Desplegar también en PRE' }).click();
  await page.getByLabel('Escribe PRO').fill('PRO');
  await button.click();
  await expect(page.getByText('No se ha programado')).toBeVisible();

  answers['POST /versions/next/await'] = (request: Request) => {
    sent.push(request.postDataJSON());
    answers[`GET ${AWAITED}`] = awaited();
    return {};
  };
  await button.click();
  const card = page.getByRole('region', { name: 'Programada' });
  await expect(card).toContainText('v1.3.0 se crea al pasar la CI');
  await expect(card).toContainText('Sale a PRO · Hoy');
  await expect(page.getByLabel('Escribe PRO')).toBeHidden();
  await expect(page.getByRole('switch', { name: 'Desplegar también en PRE' })).toBeDisabled();
  expect(sent).toEqual([{ confirmation: 'PRO', deployPre: true }]);
  await nexus.expectAccessible();

  await page.reload();
  await expect(card).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Desplegar también en PRE' })).toBeChecked();
  await card.getByRole('button', { name: 'No crear' }).click();
  await expect(card).toBeHidden();
  await expect(page.getByLabel('Escribe PRO')).toBeEnabled();

  answers[`GET ${AWAITED}`] = awaited();
  answers['GET /versions/next'] = deploying();
  await page.reload();
  await expect(card).toBeVisible();
  answers[`GET ${AWAITED}`] = awaited({ status: 'created' });
  await expect(page).toHaveURL(/\/components\/api\/versions\/next$/, { timeout: 15_000 });
});

test('says why a version was not created', async ({ nexus, page }) => {
  test.slow();
  const waiting = version({ checks: checks({ ci: 'running' }) });
  const failed = version({ checks: checks({ ci: 'failed' }) });
  const forgotten: string[] = [];
  const jobs = [ciJob('Lint', 'succeeded', 130, 82), ciJob('Tests', 'failed', 130, 1)];
  const answers = await answer(nexus, {
    'POST /components/api/version/rehearsals': waiting,
    'POST /versions/next/advance': waiting,
    [`GET ${AWAITED}`]: awaited(),
    [`GET ${CI}`]: { current: ciRun(), others: [] },
    [`GET ${CI}/usual`]: usualCi,
    [`DELETE ${AWAITED}`]: (request: Request) => {
      forgotten.push(request.method());
      answers[`GET ${AWAITED}`] = null;
      return {};
    },
  });
  await page.goto('/components/api/versions/new');
  await expect(page.getByRole('region', { name: 'Programada' })).toBeVisible();
  answers['POST /versions/next/advance'] = failed;
  answers[`GET ${CI}`] = {
    current: ciRun({ status: 'failed', finishedAt: secondsAgo(1), jobs }),
    others: [],
  };
  answers[`GET ${AWAITED}`] = awaited({ status: 'failed', reason: 'ciFailed' });
  await expect(page.getByRole('alert')).toHaveText('v1.3.0 no se ha creado: la CI ha fallado', {
    timeout: 15_000,
  });
  await expect(checksOf(page)).toContainText('1 trabajo sin pasar', {
    timeout: 15_000,
  });
  await expect(page.getByRole('button', { name: 'Repetir Tests' })).toBeVisible();
  await nexus.expectAccessible();
  answers['POST /components/api/version/rehearsals'] = version();
  answers[`GET ${CI}`] = {
    current: ciRun({ status: 'passed', finishedAt: secondsAgo(1) }),
    others: [],
  };
  await page.getByRole('button', { name: 'Volver a ensayar' }).filter({ visible: true }).click();
  await expect(page.getByLabel('Escribe PRO')).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(forgotten).toHaveLength(1);

  answers[`GET ${AWAITED}`] = awaited({ versionId: 'old', status: 'failed', reason: 'moved' });
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText('La rama ha cambiado. No se ha creado nada');
  await expect.poll(() => forgotten).toHaveLength(2);
});

test('stops when two branches collide', async ({ nexus, page }) => {
  const collided = { ...merge('main', 'staging', 'conflict', 9), files: ['package-lock.json'] };
  const answers = await answer(nexus, {
    'POST /components/api/version/rehearsals': version({
      status: 'conflict',
      merges: [...rehearsed.slice(0, 2), collided],
    }),
  });
  await page.goto('/components/api/versions/new');
  await expect(page.getByText('staging choca con main')).toBeVisible();
  await expect(page.getByText('package-lock.json')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Comparar en GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/tienda/api/compare/staging...main',
  );
  await expect(page.getByLabel('Escribe PRO')).toBeHidden();
  await nexus.expectAccessible();
  answers['POST /components/api/version/rehearsals'] = version();
  await page.getByRole('button', { name: 'Volver a ensayar' }).filter({ visible: true }).click();
  await expect(page.getByLabel('Escribe PRO')).toBeEnabled();
});

test('lets choose the number when package.json does not have it', async ({ nexus, page }) => {
  const choices = { patch: '1.2.1', minor: '1.3.0', major: '2.0.0' };
  const tags: Record<string, string> = { patch: 'v1.2.1', minor: 'v1.3.0', major: 'v2.0.0' };
  await answer(nexus, {
    'GET /components/api/version': next({ tag: null }),
    'POST /components/api/version/rehearsals': (request: Request) =>
      version({
        tag: tags[request.postDataJSON().level],
        checks: checks({ package: 'none', ci: 'none', tagWorkflow: 'failed' }),
        choices,
      }),
  });
  await page.goto('/components/api');
  await page.getByRole('link', { name: 'Crear versión' }).filter({ visible: true }).click();
  await expect(page.getByText('Subir package.json a 1.3.0')).toBeVisible();
  await page.getByRole('radio', { name: 'Grande 2.0.0' }).check();
  await expect(page.getByText('Subir package.json a 2.0.0')).toBeVisible();
  await expect(page.getByText('Workflow de PRO sin tag')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Elegir' })).toHaveAttribute(
    'href',
    '/components/api/settings/versions',
  );
  await nexus.expectAccessible();
});

test('changes nothing when a branch moves', async ({ nexus, page }) => {
  await answer(nexus, {
    'GET /versions/next': version({
      status: 'refused',
      refusal: { reason: 'moved', branch: 'develop' },
    }),
  });
  await page.goto('/components/api/versions/next');
  await expect(page.getByText('develop ha cambiado durante el ensayo')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nada ha cambiado' })).toBeVisible();
  await nexus.expectAccessible();
  await expect(page.getByRole('link', { name: 'Volver a ensayar' })).toHaveAttribute(
    'href',
    '/components/api/versions/new',
  );
});

test('repeats the deployment of a version already created', async ({ nexus, page }) => {
  let current = deploying({
    status: 'failed',
    finishedAt: secondsAgo(1),
    stages: [{ id: '2', ...step('Desplegar en PRO', 'failed', 45, 1), steps: [] }],
  });
  const sent: unknown[] = [];
  await answer(nexus, {
    'GET /operations/deployment': () => deployment({ status: 'failed' }),
    'GET /versions/next': () => current,
    'GET /operations/deployment/log': {
      lines: [{ text: 'La API no respondió 200 tras 120s', failed: true }],
    },
    'POST /operations/deployment/retry': (request: Request) => {
      sent.push(request.postDataJSON());
      current = deploying();
      return { operationId: 'again' };
    },
  });
  await page.goto('/operations/deployment');
  await expect(page).toHaveURL(/\/components\/api\/versions\/next$/);
  await expect(page.getByText('PRO sigue en v1.2.0')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'v1.3.0 creada' })).toBeVisible();
  await expect(page.getByText('La API no respondió 200 tras 120s')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Repetir despliegue' }).click();
  await expect(page.getByText('1 de 3')).toBeVisible();
  expect(sent).toEqual([{ confirmation: 'PRO' }]);
});

test('does not count what PRE has while the next version loads', async ({ nexus, page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const [pre, pro] = component.environments;
  await answer(nexus, {
    'GET /components/api': {
      ...component,
      versionSource: 'develop',
      environments: [pre, { ...pro, state: { kind: 'diverged', commits: 2 } }],
    },
    'GET /components/api/version': async () => {
      await held;
      return next({ tag: null });
    },
  });
  await page.goto('/components/api');
  await expect(page.getByRole('heading', { name: 'Ejecuciones' })).toBeVisible();
  await expect(page.getByText('por delante de PRO')).toHaveCount(0);
  release();
  await expect(page.getByRole('heading', { name: '2 cambios sin versión' })).toBeVisible();
  await expect(page.getByText('por delante de PRO')).toHaveCount(0);
});

test('has nothing to create without changes', async ({ nexus, page }) => {
  await answer(nexus, { 'GET /components/api/version': next({ tag: null, commits: [] }) });
  await page.goto('/components/api');
  await expect(page.getByText('Todo está en v1.2.0')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Crear versión' }).filter({ visible: true }),
  ).toBeDisabled();
  await nexus.expectAccessible();
});

test('configures the versions the first time and goes on to the rehearsal', async ({
  nexus,
  page,
}) => {
  const sent: unknown[] = [];
  const answers = await answer(nexus, {
    'GET /components/api/version': null,
    'GET /components/api/version/settings': { ...settings, saved: false },
    'GET /components/api/pending': next().commits,
    'POST /components/api/version/rehearsals': { code: 'notSupported', reason: 'settings' },
    'PUT /components/api/version/settings': (request: Request) => {
      sent.push(request.postDataJSON());
      answers['POST /components/api/version/rehearsals'] = version();
      return {};
    },
  });
  await page.goto('/components/api');
  await expect(page.getByRole('heading', { name: '2 cambios sin desplegar' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Desplegar' })).toHaveCount(2);
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Crear versión' }).filter({ visible: true }).click();

  await expect(page.getByLabel('Se publica en')).toHaveValue('main');
  await expect(page.getByRole('heading', { name: 'Crear versión' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Guardar y ensayar' }).click();
  await expect(page.getByLabel('Escribe PRO')).toBeEnabled();
  expect(sent).toEqual([settings.settings]);
});

test('tells what goes into a version and what it writes down', async ({ nexus, page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const REHEARSE = 'POST /components/api/version/rehearsals';
  const ready = version({ checks: [...checks(), entryCheck('passed')] });
  const answers = await answer(nexus, { [REHEARSE]: () => held.then(() => ready) });
  await page.goto('/components/api/versions/new');
  await expect(page.getByRole('status', { name: 'Cargando los cambios' })).toBeVisible();
  await nexus.expectAccessible();
  release();

  const changes = page.getByRole('list', { name: 'Cambios' }).getByRole('listitem');
  await expect(changes).toHaveCount(5);
  await page.getByRole('button', { name: 'Ver 2 más' }).click();
  await expect(changes).toHaveCount(7);
  await checksOf(page).click();
  await page.getByText('Añadir v1.3.0 a CHANGELOG.md').click();
  await expect(page.getByText('- feat(map): precios por provincia- #41')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver en GitHub' })).toHaveAttribute(
    'href',
    `https://github.com/tienda/api/compare/v1.2.0...${COMMIT}`,
  );
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Ver menos' }).click();
  await expect(changes).toHaveCount(5);

  const nothing = { features: [], fixes: [], others: [], truncated: false };
  answers[REHEARSE] = version({
    checks: [...checks(), entryCheck('none')],
    notes: nothing,
    changelog: null,
  });
  await page.reload();
  await expect(page.getByText('Todo está en v1.2.0')).toBeVisible();
  await checksOf(page).click();
  await expect(page.getByText('Nada que añadir a CHANGELOG.md')).toBeVisible();
  await expect(page.getByLabel('Escribe PRO')).toBeEnabled();
  await nexus.expectAccessible();
});

test('waits to create until GitHub tells the changes', async ({ nexus, page }) => {
  const REHEARSE = 'POST /components/api/version/rehearsals';
  const answers = await answer(nexus, {
    [REHEARSE]: version({
      checks: [...checks(), entryCheck('unknown')],
      notes: null,
      changelog: null,
    }),
  });
  await page.goto('/components/api/versions/new');
  await expect(page.getByText('GitHub no responde')).toBeVisible();
  await expect(page.getByText('CHANGELOG.md sin comprobar')).toBeVisible();
  await expect(page.getByLabel('Escribe PRO')).toBeDisabled();
  await nexus.expectAccessible();
  answers[REHEARSE] = version({ checks: [...checks(), entryCheck('passed')] });
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByLabel('Escribe PRO')).toBeEnabled();
});

test('brings the number of Android and iOS up to date', async ({ nexus, page }) => {
  const native = (status: string) => ({
    name: 'native',
    status,
    blocking: false,
    platforms: ['android', 'ios'],
  });
  const answers = await answer(nexus, {
    'POST /components/api/version/rehearsals': version({
      checks: [native('none'), ...checks()],
      merges: [],
    }),
  });
  await page.goto('/components/api/versions/new');
  await checksOf(page).click();
  await expect(page.getByText('Subir Android e iOS a 1.3.0')).toBeVisible();
  await expect(page.getByLabel('Escribe PRO')).toBeEnabled();
  await nexus.expectAccessible();
  answers['POST /components/api/version/rehearsals'] = version({
    checks: [native('passed'), ...checks()],
  });
  await page.reload();
  await checksOf(page).click();
  await expect(page.getByText('Versión 1.3.0 en Android e iOS')).toBeVisible();
});

test('says in the project which versions are ready', async ({ nexus, page }) => {
  const other = { ...component, id: 'worker', name: 'tienda-worker', state: { kind: 'failed' } };
  await page.route('**/api/projects/shop', (route) =>
    route.fulfill({ json: { id: 'shop', name: 'Tienda', components: [component, other] } }),
  );
  await page.route('**/api/projects/shop/versions', (route) =>
    route.fulfill({ json: { api: 'v1.3.0', worker: 'v2.0.0' } }),
  );
  await page.goto('/projects/shop');
  await expect(page.getByRole('link', { name: /tienda-api.*v1\.3\.0 lista/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /tienda-worker.*Fallo/ })).toBeVisible();
  await nexus.expectAccessible();
});

test('configures how versions are created', async ({ nexus, page }) => {
  const sent: unknown[] = [];
  const answers = await answer(nexus, {
    'GET /components/api/version': null,
    'GET /components/api/version/summary': null,
    'PUT /components/api/version/settings': (request: Request) => {
      sent.push(request.postDataJSON());
      answers['GET /components/api/version/summary'] = request.postDataJSON();
      return {};
    },
  });
  await page.goto('/components/api/settings');
  await page.getByRole('link', { name: 'Sin configurar' }).click();

  await expect(page.getByLabel('Sale de')).toHaveValue('develop');
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Subir staging' }).click();
  await page.getByRole('button', { name: 'Quitar develop' }).click();
  await page.getByRole('button', { name: 'Añadir rama' }).click();
  await page.getByLabel('Rama', { exact: true }).selectOption('demo');
  await expect(page.getByRole('listitem').filter({ hasText: 'demo' })).toBeVisible();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Alinea staging y demo')).toBeVisible();
  expect(sent).toEqual([{ ...settings.settings, align: ['staging', 'demo'] }]);
  await nexus.expectAccessible();
});

test('creates a version that no tag deploys', async ({ nexus, page }) => {
  const saved: { workflow?: string }[] = [];
  const created = version({ status: 'created', operation: null });
  await answer(nexus, {
    'PUT /components/api/version/settings': (request: Request) => {
      saved.push(request.postDataJSON());
      return {};
    },
    'GET /versions/next': created,
  });
  await page.goto('/components/api/settings/versions');
  await page.getByLabel('Al crear el tag').selectOption('No despliega');
  await page.getByLabel('Changelog').selectOption('No se actualiza');
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Versiones guardadas')).toBeVisible();
  expect(saved[0]).toMatchObject({ workflow: 'none', changelog: false });

  await page.goto('/components/api/versions/next');
  await expect(page.getByRole('heading', { name: 'v1.3.0 creada' })).toBeVisible();
  await nexus.expectAccessible();
});
