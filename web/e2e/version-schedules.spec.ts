import type { Page, Request, Route } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const COMMIT = '7c41d0e'.padEnd(40, '0');
/** A Monday in Madrid, when what was planned for the day has already begun. */
const NOW = new Date('2026-12-28T08:40:00Z');
const at = (time: string) => new Date(`2026-12-28T${time}:00+01:00`).toISOString();

const target = (changes: object = {}) => ({
  id: 'api',
  name: 'Castellón · API',
  target: 'server',
  tagDeploys: false,
  environments: [
    { name: 'pre', branch: 'develop', deployed: 'v2.10.2' },
    { name: 'pro', branch: 'main', deployed: 'v2.10.2' },
  ],
  ...changes,
});
const run = (changes: object = {}) => ({
  id: 'monday',
  action: 'both',
  environment: 'pro',
  state: 'waiting',
  unfinished: true,
  plannedAt: at('08:00'),
  deployAt: at('09:00'),
  taggedAt: at('08:01'),
  tag: 'v2.11.0',
  previousTag: 'v2.10.2',
  movedFrom: null,
  movedBy: null,
  reason: null,
  branches: null,
  staging: step('succeeded', '08:05'),
  deployment: null,
  rollback: null,
  returnTo: null,
  ...changes,
});
const step = (status: string, time: string) => ({
  id: `operation-${time}`,
  status,
  createdAt: at(time),
  finishedAt: status === 'running' ? null : at(time),
  url: 'https://github.com/demo/api/actions/runs/90',
});
const past = (id: string, day: string, state: string, changes: object = {}) => ({
  id,
  state,
  plannedAt: `2026-${day}T07:00:00Z`,
  tag: null,
  taggedAt: null,
  reason: null,
  ...changes,
});
const runs = [
  past('one', '12-21', 'deployed', { tag: 'v2.10.2', taggedAt: '2026-12-21T07:01:00Z' }),
  past('two', '12-14', 'unchanged'),
  past('three', '11-30', 'failed', { reason: 'conflict' }),
];
const schedule = (changes: object = {}) => ({
  id: 'weekly',
  componentId: 'api',
  component: 'Castellón · API',
  target: 'server',
  environment: 'pro',
  action: 'both',
  level: 'recommended',
  release: null,
  date: '2026-12-28',
  time: '08:00',
  deployTime: '09:00',
  repeat: 'weekly',
  requireCi: false,
  requirePre: true,
  requireIdle: true,
  requireApproval: false,
  status: 'active',
  nextRunAt: '2027-01-04T07:00:00Z',
  blockedBy: [],
  waitingUntil: null,
  lastRun: null,
  checksUrl: null,
  run: null,
  runs,
  ...changes,
});
const component = {
  id: 'api',
  name: 'API',
  target: 'server',
  repository: 'demo/api',
  environments: [
    {
      name: 'pro',
      url: null,
      deployed: { version: 'v2.11.0', number: null, commit: COMMIT },
      available: { version: null, commit: null },
    },
  ],
};

type Answers = Record<string, unknown>;

async function answer({ page }: Nexus, answers: Answers) {
  await page.route(
    (url) => /^\/api\/(schedules|components|operations)/.test(url.pathname),
    async (route: Route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/api', '');
      const found = answers[`${request.method()} ${path}`];
      const body = typeof found === 'function' ? await found(request) : found;
      if (body === undefined) return route.fulfill({ status: 404, json: { code: 'notFound' } });
      return route.fulfill({ json: body });
    },
  );
}

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true });
const choose = (page: Page, group: string, option: string) =>
  page.getByRole('group', { name: group }).getByText(option, { exact: true }).click();
const showing = (page: Page, text: string) =>
  expect(page.getByText(text, { exact: true }).filter({ visible: true }).first()).toBeVisible();

test.beforeEach(async ({ nexus, page }) => {
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
  await page.clock.setFixedTime(NOW);
});

test('programs a version and its deployment at different times', async ({ nexus, page }) => {
  const sent: object[] = [];
  await answer(nexus, {
    'GET /schedules': [schedule()],
    'GET /schedules/targets': [target()],
    'GET /schedules/targets/api/pro': [{ commit: COMMIT, version: 'v2.10.2' }],
    'POST /schedules': (request: Request) => {
      sent.push(request.postDataJSON());
      return schedule();
    },
  });
  await page.goto('/schedules/new');
  await expect(page.getByRole('radio', { name: 'Las dos' })).toBeChecked();
  await expect(page.getByText('Hay cambios nuevos')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Antes en PRE' })).toBeChecked();
  await page.getByLabel('Desde').or(page.getByLabel('Día')).fill('2027-01-04');
  await page.getByLabel('Repetir').selectOption('Cada lunes');
  await nexus.expectAccessible();

  await page.getByLabel('Desplegar a las').fill('07:30');
  await expect(page.getByText('Después de las 08:00')).toBeVisible();
  await expect(button(page, 'Programar')).toBeDisabled();
  await nexus.expectAccessible();
  await page.getByLabel('Desplegar a las').fill('09:00');
  await button(page, 'Programar').click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Cada lunes');
  await expect(dialog).toContainText('Lunes, 4 ene');
  await dialog.getByLabel('Escribe PRO').fill('PRO');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Programar' }).click();
  await expect(page.getByText('Programado para el 4 ene, 08:00')).toBeVisible();
  await showing(page, 'Cada lunes, 08:00 y 09:00');
  await nexus.expectAccessible();
  expect(sent).toEqual([
    {
      componentId: 'api',
      environment: 'pro',
      action: 'both',
      level: 'recommended',
      deployTime: '09:00',
      date: '2027-01-04',
      time: '08:00',
      repeat: 'weekly',
      requireCi: false,
      requirePre: true,
      requireIdle: true,
      requireApproval: false,
      confirmation: 'PRO',
    },
  ]);
});

test('only creates, or only deploys the last version', async ({ nexus, page }) => {
  const sent: { action?: string; level?: string; release?: object }[] = [];
  const save = (request: Request) => {
    sent.push(request.postDataJSON());
    return schedule();
  };
  await answer(nexus, {
    'GET /schedules': [schedule({ action: 'create', deployTime: null })],
    'GET /schedules/targets': [target()],
    'GET /schedules/targets/api/pro': [{ commit: COMMIT, version: 'v2.10.2' }],
    'POST /schedules': save,
  });
  await page.goto('/schedules/new');
  await choose(page, 'Qué', 'Crear versión');
  await choose(page, 'Versión', 'Arreglo');
  await expect(page.getByLabel('Desplegar a las')).toHaveCount(0);
  await expect(page.getByRole('switch')).toHaveCount(0);
  await page.getByLabel('Crear a las').fill('18:00');
  await nexus.expectAccessible();
  await button(page, 'Programar').click();
  await expect(page).toHaveURL(/\/schedules$/);
  expect(sent[0]).toMatchObject({ action: 'create', level: 'patch' });

  await page.goto('/schedules/new');
  await choose(page, 'Qué', 'Desplegar');
  await expect(page.getByRole('combobox', { name: 'Versión' })).toHaveValue('latest');
  await nexus.expectAccessible();
  await button(page, 'Programar').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Última sin desplegar');
  await dialog.getByLabel('Escribe PRO').fill('PRO');
  await dialog.getByRole('button', { name: 'Programar' }).click();
  await expect(page).toHaveURL(/\/schedules$/);
  expect(sent[1]).toMatchObject({ action: 'deploy', release: { kind: 'latest' } });
});

test('keeps together a tag that already deploys', async ({ nexus, page }) => {
  await answer(nexus, {
    'GET /schedules/targets': [target({ tagDeploys: true })],
    'GET /schedules/targets/api/pro': [],
  });
  await page.goto('/schedules/new');
  await expect(page.getByText('Al crear el tag')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Crear y desplegar' })).toBeChecked();
  await expect(page.getByLabel('Hora')).toHaveValue('08:00');
  await expect(page.getByLabel('Desplegar a las')).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Antes en PRE' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Cambiar' })).toHaveAttribute(
    'href',
    '/components/api/settings/versions',
  );
  await nexus.expectAccessible();
});

test('waits for its time, unless someone decides otherwise', async ({ nexus, page }) => {
  let current: object = schedule({ run: run() });
  await answer(nexus, {
    'GET /schedules': () => [current],
    'GET /schedules/weekly': () => current,
    'POST /schedules/weekly/runs/monday/deploy': () => {
      current = schedule({
        run: run({ state: 'deploying', deployment: step('running', '08:42') }),
      });
      return current;
    },
  });
  await page.goto('/schedules');
  await showing(page, 'Desplegará a las 09:00');
  await page.getByRole('link', { name: 'Castellón · API' }).filter({ visible: true }).click();
  await showing(page, 'Hoy, 28 dic');
  await expect(page.getByText('Crear v2.11.0')).toBeVisible();
  await expect(button(page, 'No desplegar')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Desplegar ahora').click();
  await showing(page, 'Desplegando');
  await expect(page.getByRole('link', { name: 'Ver en GitHub' })).toBeVisible();
  await nexus.expectAccessible();
});

test('waits until PRO opens, telling what the rules have moved', async ({ nexus, page }) => {
  const tomorrow = '2026-12-29T07:00:00Z';
  await answer(nexus, {
    'GET /schedules': [schedule()],
    'GET /schedules/targets': [target()],
    'GET /schedules/targets/api/pro': [{ commit: COMMIT, version: 'v2.10.2' }],
    'POST /schedules/preview': {
      createAt: at('18:00'),
      deployAt: tomorrow,
      movedFrom: at('21:00'),
      movedBy: 'hours',
    },
    'GET /schedules/weekly': schedule({
      time: '18:00',
      deployTime: '21:00',
      run: run({
        plannedAt: at('18:00'),
        taggedAt: at('18:01'),
        deployAt: tomorrow,
        movedFrom: at('21:00'),
        movedBy: 'hours',
        staging: step('succeeded', '18:05'),
      }),
      runs: [past('replaced', '12-21', 'replaced'), ...runs.slice(1)],
    }),
  });
  await page.goto('/schedules/new');
  await expect(page.getByText('Martes, 29 dic, 08:00')).toBeVisible();
  await expect(page.getByText('Fuera de horario')).toBeVisible();
  await nexus.expectAccessible();
  await page.goto('/schedules/weekly');
  await showing(page, 'Desplegará mañana a las 08:00');
  await expect(page.getByRole('listitem').filter({ hasText: 'Lunes, 21:00' })).toContainText(
    'Fuera de horario',
  );
  await showing(page, 'Martes, 08:00');
  await expect(button(page, 'Desplegar ahora')).toBeVisible();
  await expect(page.getByText('Sustituida')).toHaveCount(1);
  await nexus.expectAccessible();
});

test('goes back from what is failing', async ({ nexus, page }) => {
  const deployed = run({
    state: 'deployed',
    unfinished: false,
    deployment: step('succeeded', '09:03'),
    returnTo: 'release-1',
  });
  let current: object = schedule({ run: deployed });
  const operation = {
    id: 'back',
    environment: 'pro',
    kind: 'rollback',
    status: 'succeeded',
    stages: [],
    staleReason: null,
  };
  await answer(nexus, {
    'GET /schedules/weekly': () => current,
    'GET /components/api': component,
    'GET /operations/back': operation,
    'POST /components/api/deployments/plan': {
      kind: 'rollback',
      candidate: { commit: COMMIT, version: 'v2.10.2', title: 'Versión' },
      current: { commit: COMMIT, version: 'v2.11.0' },
      checks: [],
      ready: true,
      changes: {
        direction: 'removed',
        notes: {
          features: [{ title: 'Resumen semanal de avisos', pullRequest: 1, commit: COMMIT }],
          fixes: [],
          others: [],
          truncated: false,
        },
      },
    },
    'POST /components/api/deployments': () => {
      current = schedule({
        run: {
          ...deployed,
          state: 'retired',
          returnTo: null,
          rollback: { ...step('succeeded', '09:34'), version: 'v2.10.2' },
        },
      });
      return { operationId: 'back' };
    },
  });
  await page.goto('/schedules/weekly');
  await button(page, 'Volver a v2.10.2').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Resumen semanal de avisos');
  await dialog.getByLabel('Escribe PRO').fill('PRO');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Volver a esta versión' }).click();
  await showing(page, 'Retirada');
  await expect(button(page, 'Desplegar v2.11.0')).toBeVisible();
  await nexus.expectAccessible();
});

const endings = [
  {
    name: 'nothing new',
    run: run({ state: 'unchanged', tag: null, taggedAt: null, staging: null, unfinished: false }),
    texts: ['Sin cambios'],
  },
  {
    name: 'a conflict',
    run: run({
      state: 'failed',
      reason: 'conflict',
      branches: ['develop', 'main'],
      taggedAt: null,
      staging: null,
      unfinished: false,
    }),
    texts: ['v2.11.0 no se ha creado: develop choca con main', 'Ver ensayo', 'Volver a ensayar'],
  },
  {
    name: 'a big change',
    run: run({ state: 'review', tag: 'v3.0.0', taggedAt: null, staging: null, unfinished: false }),
    texts: ['v3.0.0 es un cambio grande', 'Revisar v3.0.0'],
  },
  {
    name: 'a failed deployment',
    run: run({ state: 'failed', deployment: step('failed', '09:02'), unfinished: false }),
    texts: ['v2.11.0 ha fallado. PRO sigue en v2.10.2', 'Reintentar'],
  },
];
for (const { name, run, texts } of endings) {
  test(`explains ${name}`, async ({ nexus, page }) => {
    await answer(nexus, { 'GET /schedules/weekly': schedule({ run }) });
    await page.goto('/schedules/weekly');
    for (const text of texts) await showing(page, text);
    await nexus.expectAccessible();
  });
}

test('rests between one time and the next', async ({ nexus, page }) => {
  await answer(nexus, { 'GET /schedules/weekly': schedule() });
  await page.goto('/schedules/weekly');
  await showing(page, 'Últimas veces');
  await showing(page, 'Conflicto');
  await showing(page, 'Lunes, 4 ene');
  await showing(page, 'Antes en PRE');
  await nexus.expectAccessible();
  await expect(page.getByRole('link', { name: /Conflicto/ })).toHaveAttribute(
    'href',
    '/schedules/history/three',
  );
  await expect(page.getByRole('link', { name: 'Ver todas' })).toHaveAttribute(
    'href',
    '/schedules/history?component=api&period=year',
  );
});

const entry = (id: string, changes: object = {}) => ({
  id,
  component: 'Castellón · API',
  target: 'server',
  action: 'both',
  environment: 'pro',
  tag: 'v2.11.0',
  plannedAt: at('08:00'),
  deployAt: at('09:00'),
  taggedAt: at('08:01'),
  endedAt: at('09:03'),
  reason: null,
  state: 'deployed',
  ...changes,
});
const history = (entries: object[], total = entries.length) => ({
  entries,
  total,
  any: true,
  components: [
    { id: 'api', name: 'Castellón · API' },
    { id: 'web', name: 'GasolinaRadar-API' },
  ],
});
const entries = [
  entry('monday'),
  entry('ci', {
    component: 'GasolinaRadar-API',
    tag: 'v1.8.3',
    state: 'failed',
    reason: 'ciFailed',
    endedAt: at('08:00'),
  }),
  entry('admin', {
    component: 'gasolinaradar-admin',
    target: 'vercel',
    action: 'deploy',
    environment: 'pre',
    tag: 'main',
    endedAt: at('07:02'),
  }),
  entry('app', {
    component: 'GasolinaRadar-app',
    target: 'mobile',
    action: 'create',
    environment: null,
    tag: 'v3.4.0',
    state: 'created',
    endedAt: '2026-12-25T17:01:00Z',
  }),
  entry('same', { tag: null, state: 'unchanged', endedAt: '2026-12-14T07:00:00Z' }),
];

test('keeps the history of what was planned', async ({ nexus, page }) => {
  const asked: string[] = [];
  await answer(nexus, {
    'GET /schedules': [schedule()],
    'GET /schedules/runs': (request: Request) => {
      const query = new URL(request.url()).searchParams;
      asked.push(query.toString());
      if (query.get('result') === 'waiting') return history([]);
      if (query.get('component')) return history(entries.slice(0, 1));
      return query.get('before')
        ? history([entry('older', { tag: 'v2.10.2' })], 6)
        : history(entries, 6);
    },
    'GET /schedules/runs/monday': {
      run: run({
        state: 'deployed',
        unfinished: false,
        deployment: step('succeeded', '09:03'),
        returnTo: 'release-1',
      }),
      schedule: { ...schedule(), deleted: false },
      current: true,
    },
  });
  await page.goto('/schedules');
  await page.getByRole('link', { name: 'Historial' }).click();
  await showing(page, 'Hoy, 09:03');
  await showing(page, 'Viernes, 18:01');
  await showing(page, 'CI con fallos');
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Ver más' }).click();
  await showing(page, 'v2.10.2');
  await expect(page.getByRole('button', { name: 'Ver más' })).toHaveCount(0);
  expect(asked.at(-1)).toContain('before=same');

  await page.getByRole('combobox', { name: 'Resultado' }).selectOption('Te espera');
  await showing(page, 'Sin resultados');
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await page.getByRole('combobox', { name: 'Componente' }).selectOption('Castellón · API');
  await expect(page.getByText('Viernes, 18:01').filter({ visible: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Castellón · API' }).filter({ visible: true }).click();

  await showing(page, 'Hoy, 28 dic');
  await expect(page.getByRole('link', { name: /Cada lunes, 08:00 y 09:00/ })).toHaveAttribute(
    'href',
    '/schedules/weekly',
  );
  await expect(page.getByRole('link', { name: /v2.11.0 en PRO/ })).toHaveAttribute(
    'href',
    '/operations/operation-09:03',
  );
  await expect(button(page, 'Volver a v2.10.2')).toBeVisible();
  await nexus.expectAccessible();
  await page
    .getByRole('link', { name: /^(Volver|Historial)$/ })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL('/schedules/history?component=api');
});

test('only looks at what came from a schedule that is gone', async ({ nexus, page }) => {
  await answer(nexus, {
    'GET /schedules/runs/old': {
      run: run({
        id: 'old',
        state: 'failed',
        reason: 'conflict',
        branches: ['develop', 'main'],
        taggedAt: null,
        staging: null,
        unfinished: false,
      }),
      schedule: { ...schedule({ status: 'done' }), deleted: true },
      current: false,
    },
  });
  await page.goto('/schedules/history/old');
  await showing(page, 'v2.11.0 no se ha creado: develop choca con main');
  await showing(page, 'Borrado');
  await expect(page.getByRole('link', { name: /Programado Borrado/ })).toHaveCount(0);
  await expect(button(page, 'Volver a ensayar')).toHaveCount(0);
  await nexus.expectAccessible();
});

test('has nothing in the history yet, or cannot read it', async ({ nexus, page }) => {
  await answer(nexus, {
    'GET /schedules/runs': { entries: [], total: 0, any: false, components: [] },
  });
  await page.goto('/schedules/history');
  await showing(page, 'Nada ejecutado');
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await nexus.expectAccessible();
  await page.goto('/schedules/history/unknown');
  await showing(page, 'No se ha podido cargar');
  await nexus.expectAccessible();
});

test('marks in the history what Nexus did and what was taken back', async ({ nexus, page }) => {
  const release = (number: number, version: string, changes: object) => ({
    externalId: version,
    number,
    version,
    commit: `${number}${COMMIT.slice(1)}`,
    title: version,
    url: null,
    createdAt: at('09:03'),
    active: false,
    expired: false,
    returnMethod: null,
    notes: { features: [], fixes: [], others: [], truncated: false },
    automatic: false,
    retired: false,
    ...changes,
  });
  await answer(nexus, {
    'GET /components/api': component,
    'GET /components/api/operations': { operations: [], autoDeployPaused: false },
    'GET /components/api/history': {
      versions: [
        release(2, 'v2.11.0', { automatic: true, retired: true }),
        release(1, 'v2.10.2', { active: true }),
      ],
      next: null,
      incomplete: false,
      failure: null,
    },
  });
  await page.goto('/components/api/history?environment=pro');
  await showing(page, 'Automática');
  await showing(page, 'Retirada');
  await showing(page, 'Activa');
  await nexus.expectAccessible();
});
