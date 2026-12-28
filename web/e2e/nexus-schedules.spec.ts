import type { Page } from '@playwright/test';
import { expect, PASSWORD, test } from './fixtures';
import { created, deployment, NexusApi, official, outdated, upToDate } from './nexus-api';

/** A Monday in Madrid, when what was planned for the day has already begun. */
const NOW = new Date('2026-12-28T07:40:00Z');
const at = (time: string) => new Date(`2026-12-28T${time}:00+01:00`).toISOString();

const run = (changes: object = {}) => ({
  id: 'monday',
  action: 'both',
  state: 'waiting',
  unfinished: true,
  plannedAt: at('08:00'),
  deployAt: at('09:00'),
  version: 'v1.1.0',
  previousVersion: 'v1.0.0',
  createdVersionAt: at('08:01'),
  deploymentId: null,
  deployedAt: null,
  returned: false,
  installed: false,
  reason: null,
  url: null,
  ...changes,
});
const past = (id: string, day: string, state: string, changes: object = {}) =>
  run({ id, state, unfinished: false, plannedAt: `2026-${day}T07:00:00Z`, ...changes });
const runs = [
  past('one', '12-21', 'deployed'),
  past('two', '12-14', 'unchanged'),
  past('three', '12-07', 'failed', { reason: 'ciFailed', createdVersionAt: null }),
];
const schedule = (changes: object = {}) => ({
  id: 'weekly',
  action: 'both',
  level: 'recommended',
  date: '2026-12-28',
  time: '08:00',
  deployTime: '09:00',
  repeat: 'weekly',
  requireIdle: true,
  requireApproval: false,
  status: 'active',
  nextRunAt: '2027-01-04T07:00:00Z',
  run: null,
  ...changes,
});

const button = (page: Page, name: string) =>
  page.getByRole('button', { name }).filter({ visible: true });
const choose = (page: Page, group: string, option: string) =>
  page.getByRole('group', { name: group }).getByText(option, { exact: true }).click();

test.beforeEach(async ({ nexus, page }) => {
  await page.clock.setFixedTime(NOW);
  await NexusApi.start(page, {});
  await page.route('**/api/account/confirmation', (route) => route.fulfill({ status: 204 }));
  const root = await nexus.account({
    username: 'admin',
    role: 'superadmin',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await nexus.signIn(root);
});

test('lists what is planned for Nexus and turns it off', async ({ nexus, page }) => {
  const create = schedule({ id: 'create', action: 'create', deployTime: null });
  const deploy = schedule({
    id: 'deploy',
    action: 'deploy',
    level: null,
    time: '09:00',
    deployTime: null,
  });
  const api = await NexusApi.start(page, {
    'GET /': {
      ...official,
      versions: official.versions.map((version, at) => ({ ...version, automatic: at === 1 })),
    },
    'GET /schedules': [create, deploy],
    'POST /schedules/create/pause': { ...create, status: 'paused' },
  });
  await page.goto('/nexus');
  await expect(page.getByRole('link', { name: 'Crear versión' }).last()).toBeVisible();
  await expect(page.getByText('Lunes, 08:00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Automática')).toBeVisible();
  await nexus.expectAccessible();

  api.answer('GET /schedules', [{ ...create, status: 'paused' }, deploy]);
  const toggle = page.getByRole('switch', { name: 'Crear versión, Lunes, 08:00' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(page.getByText('En pausa')).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');

  api.answer('GET /schedules', []);
  api.answer('GET /', upToDate);
  await page.reload();
  await expect(page.getByText('Nada programado')).toBeVisible();
  await nexus.expectAccessible();
});

test('plans to create and deploy Nexus, saying who it is', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {
    'GET /': official,
    'POST /schedules': () => ({ status: 201, body: schedule() }),
  });
  await page.goto('/nexus');
  await page.getByRole('link', { name: 'Programar' }).click();
  await expect(page).toHaveURL('/nexus/schedules/new');
  await page.getByLabel('Día').fill('2027-01-04');
  await page.getByLabel('Repetir').selectOption('Cada lunes');
  await expect(page.getByText('Con vuelta atrás')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByLabel('Desplegar a las').fill('07:00');
  await expect(page.getByText('Después de las 08:00')).toBeVisible();
  await expect(button(page, 'Programar')).toBeDisabled();
  await page.getByLabel('Desplegar a las').fill('09:00');

  await button(page, 'Programar').click();
  const dialog = page.getByRole('dialog', { name: 'Confirma que eres tú' });
  await expect(dialog).toContainText('Cada lunes');
  await expect(dialog).toContainText('09:00');
  await nexus.expectAccessible();
  expect(api.requests.some(({ route }) => route === 'POST /schedules')).toBe(false);
  await dialog.getByLabel('Código').fill('123456');
  await dialog.getByRole('button', { name: 'Programar' }).click();
  await expect(page).toHaveURL('/nexus');
  await expect(page.getByText('Programado para el 4 ene, 08:00')).toBeVisible();
  expect(api.requests).toContainEqual({
    route: 'POST /schedules',
    body: {
      action: 'both',
      level: 'recommended',
      date: '2027-01-04',
      time: '08:00',
      deployTime: '09:00',
      repeat: 'weekly',
      requireIdle: true,
      requireApproval: false,
    },
  });
});

test('only creates, without asking who it is', async ({ page }) => {
  const api = await NexusApi.start(page, {
    'GET /': official,
    'POST /schedules': () => ({ status: 201, body: schedule({ action: 'create' }) }),
  });
  await page.goto('/nexus/schedules/new');
  await choose(page, 'Qué', 'Crear versión');
  await choose(page, 'Versión', 'Novedad');
  await expect(page.getByText('Aprobación manual')).toBeHidden();
  await button(page, 'Programar').click();
  await expect(page).toHaveURL('/nexus');
  expect(api.requests.find(({ route }) => route === 'POST /schedules')?.body).toMatchObject({
    action: 'create',
    level: 'minor',
  });
});

test('other installations deploy the last version', async ({ nexus, page }) => {
  await NexusApi.start(page, { 'GET /': outdated });
  await page.goto('/nexus/schedules/new');
  await expect(page.getByRole('combobox', { name: 'Versión' })).toHaveValue('latest');
  await expect(page.getByLabel('Hora')).toHaveValue('08:00');
  await expect(page.getByText('Qué', { exact: true })).toBeHidden();
  await nexus.expectAccessible();
});

test('shows what is planned, changes it and removes it', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {
    'GET /': official,
    'GET /schedules/weekly': { ...schedule(), runs },
    'PUT /schedules/weekly': schedule({ level: 'patch' }),
    'DELETE /schedules/weekly': () => ({ status: 204 }),
  });
  await page.goto('/nexus/schedules/weekly');
  await expect(page.getByText('Cada lunes, 09:00')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver todas' })).toHaveAttribute(
    'href',
    '/nexus/history?period=year',
  );
  await expect(page.getByText('Lunes, 4 ene')).toBeVisible();
  await expect(page.getByText('CI con fallos')).toBeVisible();
  await expect(page.getByText('Ensayo correcto')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('link', { name: 'Editar' }).filter({ visible: true }).click();
  await choose(page, 'Versión', 'Arreglo');
  await button(page, 'Programar').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Código').fill('123456');
  await dialog.getByRole('button', { name: 'Programar' }).click();
  await expect(page).toHaveURL('/nexus');
  expect(api.requests.find(({ route }) => route.startsWith('PUT'))?.body).toMatchObject({
    level: 'patch',
    date: '2026-12-28',
  });

  await page.goto('/nexus/schedules/weekly');
  await button(page, 'Borrar').click();
  await nexus.expectAccessible();
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click();
  await expect(page.getByText('Programado borrado')).toBeVisible();
});

test('deploys before its time, or not at all', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {
    'GET /schedules/weekly': { ...schedule({ run: run() }), runs },
    'POST /schedules/weekly/runs/monday/skip': {
      ...schedule({ run: run({ state: 'skipped', unfinished: false }) }),
      runs,
    },
    'POST /schedules/weekly/runs/monday/deploy': {
      ...schedule({ run: run({ state: 'deploying', deploymentId: '9' }) }),
      runs,
    },
    'GET /deployments/9': deployment(2),
  });
  await page.goto('/nexus/schedules/weekly');
  await expect(page.getByText('Desplegará a las 09:00')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'No desplegar' }).click();
  await expect(page.getByText('Sin desplegar')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Desplegar ahora' }).click();
  await expect(page).toHaveURL('/nexus/deployments/9');
  expect(api.requests.some(({ route }) => route.endsWith('/deploy'))).toBe(true);
});

test('goes back from what was deployed by itself', async ({ nexus, page }) => {
  const deployed = run({
    state: 'deployed',
    unfinished: false,
    deploymentId: '8',
    deployedAt: at('09:03'),
    installed: true,
  });
  const api = await NexusApi.start(page, {
    'GET /': {
      ...upToDate,
      version: 'v1.1.0',
      previous: { ...upToDate.previous, version: 'v1.0.0' },
    },
    'GET /schedules/weekly': { ...schedule({ run: deployed }), runs },
    'POST /deployments': { id: '9' },
    'GET /deployments/9': deployment(1, { version: 'v1.0.0', from: 'v1.1.0' }),
  });
  await page.goto('/nexus/schedules/weekly');
  await expect(
    page.getByText('Desplegada', { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByText('09:03')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Volver a v1.0.0' }).click();
  const dialog = page.getByRole('dialog', { name: '¿Volver a v1.0.0?' });
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Volver a v1.0.0' }).click();
  await expect(page).toHaveURL('/nexus/deployments/9');
  expect(api.requests).toContainEqual({ route: 'POST /deployments', body: { version: 'v1.0.0' } });
});

const problems: [string, object, string, string][] = [
  [
    'a deployment that fails',
    {
      state: 'failed',
      deploymentId: '8',
      deployedAt: at('09:02'),
      returned: true,
      url: 'https://github.com/runs/8',
    },
    'v1.1.0 no responde. Nexus ha vuelto a v1.0.0',
    'Reintentar',
  ],
  [
    'a version that was not created',
    { state: 'failed', reason: 'ciFailed', createdVersionAt: null },
    'v1.1.0 no se ha creado: CI con fallos',
    'Reintentar',
  ],
  [
    'a version with no way back',
    { state: 'review', reason: 'irreversible' },
    'v1.1.0 no tiene vuelta atrás',
    'Revisar v1.1.0',
  ],
  [
    'a big change',
    { state: 'review', version: 'v2.0.0', createdVersionAt: null },
    'v2.0.0 es un cambio grande',
    'Revisar v2.0.0',
  ],
];
for (const [name, changes, note, action] of problems) {
  test(`explains ${name}`, async ({ nexus, page }) => {
    await NexusApi.start(page, {
      'GET /': created,
      'GET /schedules/weekly': {
        ...schedule({ run: run({ unfinished: false, ...changes }) }),
        runs,
      },
    });
    await page.goto('/nexus/schedules/weekly');
    await expect(page.getByText(note)).toBeVisible();
    await expect(
      page.getByRole(action === 'Reintentar' ? 'button' : 'link', { name: action }),
    ).toBeVisible();
    await nexus.expectAccessible();
  });
}

test('tells when it cannot be read', async ({ nexus, page }) => {
  await NexusApi.start(page, {});
  await page.goto('/nexus/schedules/weekly');
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await nexus.expectAccessible();
});

test('keeps the history of what Nexus had planned', async ({ nexus, page }) => {
  const entry = (one: object, endedAt: string) => ({ ...one, endedAt });
  const deployed = run({
    state: 'deployed',
    unfinished: false,
    deploymentId: '8',
    deployedAt: at('09:03'),
    installed: true,
  });
  const api = await NexusApi.start(page, {
    'GET /': official,
    'GET /schedules/runs': {
      entries: [
        entry(deployed, at('09:03')),
        entry(past('same', '12-21', 'unchanged', { version: null }), '2026-12-21T07:00:00Z'),
        entry(
          past('silent', '12-18', 'failed', { action: 'deploy', returned: true }),
          '2026-12-18T20:05:00Z',
        ),
        entry(
          past('created', '12-07', 'created', { action: 'create', version: 'v1.0.0' }),
          '2026-12-07T07:01:00Z',
        ),
      ],
      total: 4,
      any: true,
    },
    'GET /schedules/runs/monday': { run: deployed, schedule: schedule(), current: true },
    'GET /schedules/runs/silent': {
      run: past('silent', '12-18', 'failed', { action: 'deploy', returned: true }),
      schedule: null,
      current: false,
    },
  });
  await page.goto('/nexus');
  await page.getByRole('link', { name: 'Historial', exact: true }).click();
  await expect(page).toHaveURL('/nexus/history');
  const visible = (text: string) => page.getByText(text, { exact: true }).filter({ visible: true });
  await expect(visible('Hoy, 09:03')).toBeVisible();
  await expect(visible('No responde')).toBeVisible();
  await nexus.expectAccessible();

  await page
    .getByRole('link', { name: 'Crear y desplegar' })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByRole('link', { name: /Cada lunes, 08:00 y 09:00/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Despliegue/ })).toHaveAttribute(
    'href',
    '/nexus/deployments/8',
  );
  await expect(button(page, 'Volver a v1.0.0')).toBeVisible();
  await nexus.expectAccessible();

  await page.goto('/nexus/history/silent');
  await expect(page.getByText('Borrado')).toBeVisible();
  await expect(button(page, 'Reintentar')).toHaveCount(0);

  api.answer('GET /schedules/runs', { entries: [], total: 0, any: false });
  await page.goto('/nexus/history');
  await expect(page.getByText('Nada ejecutado')).toBeVisible();
  await nexus.expectAccessible();
});
