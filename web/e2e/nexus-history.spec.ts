import { expect, PASSWORD, test } from './fixtures';
import { automatic, deployment, NexusApi, notes, official, step } from './nexus-api';

/** A Wednesday. */
const NOW = new Date('2026-12-30T18:00:00Z');
const entry = (version: string, state: string, changes: object = {}) => ({
  id: version,
  version,
  action: null,
  state,
  created: null,
  deployed: null,
  failure: null,
  planned: null,
  ...changes,
});
const pending = entry('v1.5.0', 'pending', {
  created: step('created', '2026-12-30T15:40:00Z'),
  planned: step('planned', '2026-12-31T08:00:00Z', { ...automatic, runId: 'daily' }),
});
const failedCreation = step('ran', '2026-12-04T17:00:00Z', { ...automatic, reason: 'ciFailed' });
const history = {
  official: true,
  entries: [
    pending,
    entry('v1.4.0', 'installed', {
      created: step('created', '2026-12-29T18:20:00Z'),
      deployed: step('deployed', '2026-12-30T08:00:00Z', { ...automatic, deploymentId: '8' }),
    }),
    entry('v1.3.2', 'deployed', {
      created: step('created', '2026-12-29T09:05:00Z'),
      deployed: step('deployed', '2026-12-29T09:12:00Z', { deploymentId: '7' }),
    }),
    {
      ...entry('', 'unchanged'),
      id: 'same',
      version: null,
      action: 'both',
      created: step('ran', '2026-12-25T17:00:00Z', automatic),
    },
    entry('v1.2.0', 'deployed', {
      created: step('created', '2026-12-18T17:00:00Z', automatic),
      deployed: step('deployed', '2026-12-21T08:00:00Z', { ...automatic, deploymentId: '6' }),
    }),
    entry('v1.1.0', 'replaced', { created: step('created', '2026-12-11T17:00:00Z', automatic) }),
    {
      ...entry('', 'failed'),
      id: 'broken',
      version: null,
      action: 'both',
      created: failedCreation,
      failure: failedCreation,
    },
  ],
};
const schedule = {
  id: 'daily',
  action: 'deploy',
  level: null,
  date: '2026-12-28',
  time: '09:00',
  deployTime: null,
  deployDay: null,
  repeat: 'daily',
  requireIdle: true,
  requireApproval: false,
  status: 'active',
  nextRunAt: '2026-12-31T08:00:00Z',
  username: 'admin',
};
const details = (found: object, changes: object = {}) => ({
  ...found,
  official: true,
  notes,
  schedule: null,
  waiting: null,
  installable: false,
  previous: null,
  ...changes,
});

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

test('tells who created and deployed each version, week by week', async ({ nexus, page }) => {
  await NexusApi.start(page, { 'GET /': official, 'GET /history': history });
  const visible = (text: string) => page.getByText(text, { exact: true }).filter({ visible: true });
  await page.goto('/nexus');
  await expect(page.getByText('2 despliegues · 1 a mano · 1 programado')).toBeVisible();
  await expect(visible('v1.3.2')).toBeVisible();
  await expect(visible('v1.1.0')).toHaveCount(0);
  await nexus.expectAccessible();

  await page.getByRole('link', { name: 'Ver todo' }).click();
  await expect(page).toHaveURL('/nexus/history');
  for (const week of ['Esta semana', 'Semana pasada', '7 – 13 dic', '30 nov – 6 dic']) {
    await expect(page.getByRole('heading', { name: week })).toBeVisible();
  }
  await expect(visible('A mano · Admin')).toHaveCount(4);
  await expect(visible('Programado · Sistema')).toHaveCount(6);
  await expect(visible('CI con fallos')).toBeVisible();
  await expect(visible('Sin cambios')).toHaveCount(0);
  await nexus.expectAccessible();

  await page.getByText('Mixto', { exact: true }).click();
  await expect(page).toHaveURL('/nexus/history?how=mixed');
  await expect(visible('v1.5.0')).toBeVisible();
  await expect(visible('v1.3.2')).toHaveCount(0);
  await page.getByLabel('Estado').selectOption('Sin cambios');
  await expect(page.getByText('Sin resultados')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await expect(page).toHaveURL('/nexus/history');
  await page.getByLabel('Estado').selectOption('Sin cambios');
  await expect(
    page.locator('a[href^="/nexus/history/same"]').filter({ visible: true }),
  ).toBeVisible();
  await page.getByLabel('Periodo').selectOption('Hoy');
  await expect(page.getByText('Sin resultados')).toBeVisible();
});

test('follows a version from its creation', async ({ nexus, page }) => {
  const created = step('created', '2026-12-22T16:10:00Z');
  const deployed = step('deployed', '2026-12-23T10:32:00Z', { deploymentId: '5' });
  const found = entry('v1.3.0', 'deployed', { created, deployed });
  const failed = step('failed', '2026-12-23T08:00:00Z', {
    ...automatic,
    deploymentId: '4',
    returned: true,
  });
  await NexusApi.start(page, {
    'GET /history': { official: true, entries: [found] },
    'GET /history/v1.3.0': details(found, { steps: [created, failed, deployed], schedule }),
    'GET /deployments/5': deployment(5, { status: 'succeeded', version: 'v1.3.0' }),
  });
  await page.goto('/nexus/history?how=hand');
  await page.getByRole('link', { name: 'v1.3.0' }).filter({ visible: true }).click();
  await expect(page).toHaveURL('/nexus/versions/v1.3.0?how=hand');
  await expect(page.getByRole('heading', { name: 'v1.3.0' })).toBeVisible();
  await expect(page.getByText('Despliegue fallido')).toBeVisible();
  await expect(page.getByText('No responde')).toBeVisible();
  await expect(page.getByText('Entrar con QR desde el móvil')).toBeVisible();
  await expect(page.getByRole('link', { name: /Programado por Admin/ })).toHaveAttribute(
    'href',
    '/nexus/schedules/daily',
  );
  await nexus.expectAccessible();

  await page.getByRole('link', { name: /^Desplegada/ }).click();
  await expect(page).toHaveURL('/nexus/deployments/5?past=true');
  await expect(page.getByText('Desplegada', { exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await nexus.expectAccessible();
  await page.goBack();
  await page
    .getByRole('link', { name: /^(Volver|Historial)$/ })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL('/nexus/history?how=hand');
});

test('decides about a version that waits', async ({ nexus, page }) => {
  const steps = [pending.created, pending.planned];
  const api = await NexusApi.start(page, {
    'GET /history/v1.5.0': details(pending, {
      steps,
      schedule,
      waiting: { id: 'run', scheduleId: 'daily' },
      installable: true,
    }),
    'POST /schedules/daily/runs/run/skip': {
      ...schedule,
      run: { state: 'skipped', deploymentId: null },
    },
  });
  await page.goto('/nexus/versions/v1.5.0');
  await expect(page.getByText('Mañana, 09:00')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desplegar ahora' })).toBeVisible();
  await nexus.expectAccessible();
  const skipped = step('skipped', '2026-12-30T18:00:00Z');
  api.answer(
    'GET /history/v1.5.0',
    details(
      { ...pending, planned: null },
      { steps: [pending.created, skipped], installable: true },
    ),
  );
  await page.getByRole('button', { name: 'No desplegar' }).click();
  await expect(page.getByRole('link', { name: 'Desplegar v1.5.0' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desplegar ahora' })).toHaveCount(0);
});

test('has a word for a history that is empty or cannot be read', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {});
  await page.goto('/nexus/history');
  await expect(page.getByText('Sin versiones')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Crear versión' })).toBeVisible();
  await nexus.expectAccessible();
  api.answer('GET /history', () => ({ status: 500, body: {} }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await nexus.expectAccessible();
  await page.goto('/nexus/versions/v9.9.9');
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
});
