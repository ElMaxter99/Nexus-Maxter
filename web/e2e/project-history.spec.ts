import type { Request, Route } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

/** A Wednesday. */
const NOW = new Date('2026-12-30T18:00:00Z');
const COMMIT = '7c41d0e'.padEnd(40, '0');
const automatic = { scheduled: true, author: null, scheduleId: 'daily' };

const step = (kind: string, at: string, changes: object = {}) => ({
  kind,
  environment: null,
  at,
  scheduled: false,
  author: 'maxter',
  other: null,
  operationId: null,
  runId: null,
  scheduleId: null,
  reason: null,
  ...changes,
});
const deployed = (environment: string, at: string, changes: object = {}) =>
  step('deployed', at, { environment, operationId: `${environment}-1`, ...changes });
const entry = (component: string, name: string, state: string, changes: object = {}) => ({
  id: `${component}/${name}`,
  component,
  key: name,
  name,
  goal: 'pro',
  action: null,
  state,
  at: '2026-12-30T15:40:00Z',
  created: null,
  places: { pre: null, pro: null },
  planned: null,
  ways: { hand: true, scheduled: false },
  failure: null,
  hit: null,
  ...changes,
});
const pending = entry('api', 'v2.12.0', 'pending', {
  created: step('created', '2026-12-30T15:40:00Z'),
  places: { pre: deployed('pre', '2026-12-30T15:52:00Z'), pro: null },
  planned: step('planned', '2026-12-31T08:00:00Z', { ...automatic, environment: 'pro' }),
  ways: { hand: true, scheduled: true },
});
const active = entry('web', 'v1.9.1', 'active', {
  at: '2026-12-30T08:00:00Z',
  created: step('created', '2026-12-29T18:20:00Z'),
  places: {
    pre: deployed('pre', '2026-12-29T18:28:00Z'),
    pro: deployed('pro', '2026-12-30T08:00:00Z', automatic),
  },
  ways: { hand: true, scheduled: true },
});
const outside = { scheduled: null, author: null, operationId: null };
const previous = entry('api', 'v2.10.1', 'previous', {
  at: '2026-12-21T09:15:00Z',
  created: step('created', '2026-12-21T09:02:00Z'),
  places: {
    pre: deployed('pre', '2026-12-21T09:06:00Z'),
    pro: deployed('pro', '2026-12-21T09:15:00Z', outside),
  },
});
const run = (id: string, state: string, at: string, reason: string | null = null) =>
  entry('api', '', state, {
    id,
    key: null,
    name: null,
    action: 'both',
    at,
    created: step('ran', at, { ...automatic, runId: id, reason }),
    failure: reason,
    ways: { hand: false, scheduled: true },
  });
const entries = [
  pending,
  active,
  previous,
  run('same', 'unchanged', '2026-12-14T07:00:00Z'),
  run('ci', 'failed', '2026-12-07T07:00:00Z', 'ciFailed'),
];
const history = {
  components: [
    { id: 'api', name: 'API', target: 'server' },
    { id: 'web', name: 'Web', target: 'vercel' },
  ],
  entries,
  incomplete: false,
};
const environment = (name: string, version: string) => ({
  name,
  branch: 'main',
  url: null,
  deployed: { version, number: null, commit: COMMIT, title: null, at: null },
  available: { version: null, commit: null },
  state: { kind: 'upToDate' },
  lastStatus: 'succeeded',
  checkedAt: NOW.toISOString(),
  checkFailure: null,
});
const component = (id: string, name: string, target: string) => ({
  id,
  projectId: 'shop',
  name,
  target,
  repository: `demo/${id}`,
  state: { kind: 'upToDate' },
  approval: null,
  environments: [environment('pre', 'v2.12.0'), environment('pro', 'v2.11.0')],
});
const project = {
  id: 'shop',
  name: 'Castellón Comercio',
  components: [component('api', 'API', 'server'), component('web', 'Web', 'vercel')],
};
const notes = {
  features: [{ title: 'Ofertas con fecha de fin', pullRequest: 5, commit: COMMIT }],
  fixes: [{ title: 'Las reseñas repetidas se juntan', pullRequest: 6, commit: COMMIT }],
  others: [],
  truncated: false,
};
const details = (found: ReturnType<typeof entry>, steps: object[], changes: object = {}) => ({
  ...found,
  component: { id: 'api', name: 'API', target: 'server', projectId: 'shop' },
  steps,
  notes,
  notesFailure: null,
  changesUrl: 'https://github.com/demo/api/compare/a...b',
  url: null,
  returnTo: null,
  previous: null,
  deployable: null,
  schedule: null,
  scheduledBy: 'maxter',
  waiting: null,
  ...changes,
});

type Answers = Record<string, unknown>;

const answer = ({ page }: Nexus, answers: Answers) =>
  page.route(
    (url) => /^\/api\/(projects|components|operations|schedules)/.test(url.pathname),
    async (route: Route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/api', '');
      const found = answers[`${request.method()} ${path}`];
      const body = typeof found === 'function' ? await found(request) : found;
      if (body === undefined) return route.fulfill({ status: 404, json: { code: 'notFound' } });
      return route.fulfill({ json: body });
    },
  );

const base: Answers = {
  'GET /projects/shop': project,
  'GET /projects/shop/versions': {},
  'GET /projects/shop/history': history,
  'GET /components/api': project.components[0],
};

test.beforeEach(async ({ nexus, page }) => {
  await page.clock.setFixedTime(NOW);
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
});

test('gathers the versions of every component, week by week', async ({ nexus, page }) => {
  await answer(nexus, base);
  const visible = (text: string) => page.getByText(text, { exact: true }).filter({ visible: true });
  await page.goto('/projects/shop');
  await expect(page.getByText('1 despliegue en PRO · programado')).toBeVisible();
  await expect(visible('Fuera de Nexus')).toHaveCount(1);
  await expect(visible('Sin cambios')).toHaveCount(0);
  await nexus.expectAccessible();

  await page.getByRole('link', { name: 'Ver todo' }).click();
  await expect(page).toHaveURL('/projects/shop/history');
  for (const week of ['Esta semana', 'Semana pasada', '7 – 13 dic']) {
    await expect(page.getByRole('heading', { name: week })).toBeVisible();
  }
  await expect(page.getByText('1 despliegue en PRO · fuera de Nexus')).toBeVisible();
  await expect(visible('Mañana, 09:00')).toBeVisible();
  await expect(visible('CI con fallos')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByText('Programado', { exact: true }).click();
  await expect(page).toHaveURL('/projects/shop/history?how=scheduled');
  await expect(visible('v2.10.1')).toHaveCount(0);
  await page.getByLabel('Componente').selectOption('Web');
  await expect(visible('v2.12.0')).toHaveCount(0);
  await page.getByLabel('Estado').selectOption('Fallida');
  await expect(page.getByText('Sin resultados')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await page.getByLabel('Estado').selectOption('Sin cambios');
  await expect(
    page.locator('a[href^="/schedules/history/same"]').filter({ visible: true }),
  ).toBeVisible();
});

test('finds a feature, reading from GitHub until none is missing', async ({ nexus, page }) => {
  let rounds = 0;
  await answer(nexus, {
    ...base,
    'GET /projects/shop/history': (request: Request) => {
      const search = new URL(request.url()).searchParams.get('search');
      if (!search) return history;
      if (search !== 'resenas') return { ...history, entries: [] };
      rounds++;
      if (rounds < 5) return { ...history, entries: [], incomplete: true };
      return { ...history, entries: [{ ...previous, hit: 'Las reseñas repetidas se juntan' }] };
    },
  });
  await page.goto('/projects/shop/history?period=year');
  const search = page.getByRole('searchbox', { name: 'Buscar' });
  await search.pressSequentially('resenas');
  await expect(
    page.getByText('Las reseñas repetidas se juntan').filter({ visible: true }),
  ).toBeVisible();
  await expect(search).toHaveValue('resenas');
  await expect(page).toHaveURL('/projects/shop/history?period=year&search=resenas');
  expect(rounds).toBe(5);
  await nexus.expectAccessible();
  await search.fill('nada');
  await expect(page.getByText('Sin resultados')).toBeVisible();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByText('v2.12.0').filter({ visible: true })).toBeVisible();
});

test('says that there is nothing yet, or that it cannot be read', async ({ nexus, page }) => {
  let works = false;
  await answer(nexus, {
    ...base,
    'GET /projects/shop/history': () => (works ? { ...history, entries: [] } : undefined),
  });
  await page.goto('/projects/shop/history');
  await expect(page.getByText('No se ha podido cargar')).toBeVisible();
  await nexus.expectAccessible();
  works = true;
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('heading', { name: 'Sin versiones' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Crear versión' })).toHaveAttribute(
    'href',
    '/components/api/versions/new',
  );
  await nexus.expectAccessible();
});

test('follows a version until PRO, and decides on it', async ({ nexus, page }) => {
  const steps = [pending.created, pending.places.pre, pending.planned] as unknown[] as object[];
  let decided = false;
  await answer(nexus, {
    ...base,
    'GET /components/api/history/v2.12.0': () =>
      details(
        decided ? { ...pending, state: 'deploying' } : pending,
        decided
          ? [
              ...steps.slice(0, 2),
              step('deploying', NOW.toISOString(), { environment: 'pro', operationId: 'pro-2' }),
            ]
          : steps,
        decided
          ? {}
          : {
              waiting: { id: 'today', scheduleId: 'daily' },
              schedule: {
                id: 'daily',
                action: 'deploy',
                repeat: 'weekdays',
                date: '2026-12-28',
                time: '09:00',
                deployTime: null,
                nextRunAt: '2026-12-31T08:00:00Z',
              },
            },
      ),
    'POST /schedules/daily/runs/today/deploy': () => {
      decided = true;
      return {};
    },
    'GET /operations/pro-2': { id: 'pro-2', status: 'running' },
  });
  await page.goto('/projects/shop/history?how=hand');
  await page
    .locator('a[href^="/components/api/history/v2.12.0"]')
    .filter({ visible: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Recorrido' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Desplegada en PRE/ })).toHaveAttribute(
    'href',
    '/operations/pre-1',
  );
  await expect(page.getByText('Programado por Maxter')).toBeVisible();
  await expect(page.getByText('Ofertas con fecha de fin')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver en GitHub' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Pasar a PRO ahora' }).click();
  await expect(page.getByRole('link', { name: 'Ver despliegue' })).toHaveAttribute(
    'href',
    '/operations/pro-2',
  );
  await nexus.expectAccessible();
  await page
    .getByRole('link', { name: /^(Volver|Historial)$/ })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL('/projects/shop/history?how=hand');
});

test('tells what failed and what was taken back', async ({ nexus, page }) => {
  const failure = step('failed', '2026-12-21T08:02:00Z', {
    ...automatic,
    environment: 'pro',
    operationId: 'pro-0',
    reason: 'verify',
  });
  await answer(nexus, {
    ...base,
    'GET /components/api/history/v2.10.1': details(
      { ...previous, state: 'retired' },
      [
        previous.created,
        failure,
        previous.places.pro,
        step('returned', '2026-12-21T10:00:00Z', { other: 'v2.10.0', operationId: 'back' }),
      ] as object[],
      { deployable: { environment: 'pro', ref: 'v2.10.1' }, notes: null, notesFailure: 'quota' },
    ),
  });
  await page.goto('/components/api/history/v2.10.1');
  await expect(page.getByText('Retirada')).toBeVisible();
  await expect(page.getByText('La web no responde')).toBeVisible();
  await expect(page.getByRole('link', { name: /Vuelta a v2.10.0/ })).toBeVisible();
  await expect(page.getByText('Fuera de Nexus')).toBeVisible();
  await expect(page.getByText('GitHub no responde')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desplegar v2.10.1' })).toBeVisible();
  await nexus.expectAccessible();
});

test('old addresses lead to the history of the project', async ({ nexus, page }) => {
  await answer(nexus, { ...base, 'GET /schedules': [] });
  await page.goto('/components/api/history?environment=pro');
  await expect(page).toHaveURL('/projects/shop/history?component=api');
  await expect(page.getByLabel('Componente')).toHaveValue('api');
  await page.goto('/components/api/history/pro/7');
  await expect(page).toHaveURL('/projects/shop/history?component=api');
  await page.goto('/schedules/history');
  await expect(page).toHaveURL('/schedules');
});
