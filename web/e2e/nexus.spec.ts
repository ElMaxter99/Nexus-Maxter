import type { Page } from '@playwright/test';
import { expect, PASSWORD, test } from './fixtures';
import {
  ago,
  ciJob,
  ciJobs,
  ciOnly,
  ciRun,
  created,
  deploying,
  deployment,
  NexusApi,
  nextVersion,
  official,
  outdated,
  upToDate,
} from './nexus-api';
import { failure } from './setup-api';

test.beforeEach(async ({ nexus, page }) => {
  await NexusApi.start(page, {});
  await nexus.signIn(
    await nexus.account({
      username: 'admin',
      role: 'superadmin',
      password: PASSWORD,
      secondFactor: 'app',
    }),
  );
});

const checksOf = (page: Page) => page.locator('.checks-card > details > summary');

test('updates Nexus to the last version', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {
    'GET /new-version': { version: 'v1.1.0' },
    'GET /': outdated,
    'POST /deployments': { id: '9' },
    'GET /deployments/9': deployment(2),
  });
  await page.goto('/account/version');
  await expect(page).toHaveURL('/nexus');
  await expect(page.getByRole('img', { name: 'Versión nueva' })).toBeVisible();
  await expect(page.getByText('v1.1.0', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Entrar con QR desde el móvil')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('button', { name: 'Actualizar' }).click();
  const dialog = page.getByRole('dialog', { name: '¿Actualizar a v1.1.0?' });
  await expect(dialog).toContainText('2 cambios');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Actualizar' }).click();

  await expect(page).toHaveURL('/nexus/deployments/9');
  await expect(page.getByText('Paso 3 de 5')).toBeVisible();
  await nexus.expectAccessible();
  expect(api.requests).toContainEqual({
    route: 'POST /deployments',
    body: { version: 'v1.1.0' },
  });

  api.answer('GET /', { ...upToDate, version: 'v1.1.0' });
  api.answer('GET /deployments/9', deployment(5, { status: 'succeeded' }));
  await expect(page.getByText('Nexus actualizado a v1.1.0')).toBeVisible();
  await expect(page).toHaveURL('/nexus');
  await expect(page.getByText('Nada', { exact: true })).toBeVisible();
  await nexus.expectAccessible();
});

test('goes back to the previous version', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {
    'GET /': upToDate,
    'POST /deployments': { id: '9' },
    'GET /deployments/9': deployment(5, {
      status: 'succeeded',
      version: 'v0.9.0',
      from: 'v1.0.0',
    }),
  });
  await page.goto('/nexus');
  await page.getByRole('button', { name: 'Volver a v0.9.0' }).click();
  const dialog = page.getByRole('dialog', { name: '¿Volver a v0.9.0?' });
  await expect(dialog).toContainText('Se quita');
  await expect(dialog).toContainText('No cambia');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Volver a v0.9.0' }).click();
  await expect(page.getByText('Nexus ha vuelto a v0.9.0')).toBeVisible();
  expect(api.requests).toContainEqual({ route: 'POST /deployments', body: { version: 'v0.9.0' } });
});

test('says why it has not been updated', async ({ nexus, page }) => {
  const phases = (failed: number) =>
    deployment(5).phases.map((phase, index) => ({
      ...phase,
      status: index === failed ? 'failed' : index < failed ? 'succeeded' : 'skipped',
    }));
  const api = await NexusApi.start(page, {
    'GET /': outdated,
    'GET /deployments/9': deployment(0, { status: 'failed', reason: 'token', phases: phases(0) }),
  });
  await page.goto('/nexus/deployments/9');
  await expect(page.getByRole('alert')).toContainText('No se ha actualizado');
  await expect(page.getByText('npm run setup:token')).toBeVisible();
  await nexus.expectAccessible();

  api.answer(
    'GET /deployments/9',
    deployment(4, { status: 'failed', returned: true, phases: phases(4) }),
  );
  await page.reload();
  await expect(page.getByRole('alert')).toContainText(
    'v1.1.0 no responde. Nexus ha vuelto a v1.0.0',
  );
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Reintentar' }).click();
  await expect(page.getByRole('dialog', { name: '¿Actualizar a v1.1.0?' })).toBeVisible();
  await expect(page).toHaveURL('/nexus');
});

test('tells what it needs to find versions', async ({ nexus, page }) => {
  const without = { ...upToDate, installedAt: null, previous: null };
  const api = await NexusApi.start(page, {
    'GET /': { ...without, obstacle: 'access', accessUrl: 'https://github.com/apps/nexus' },
  });
  await page.goto('/nexus');
  await expect(page.getByRole('heading', { name: 'Sin acceso a lucia/nexus' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Dar acceso en GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/apps/nexus',
  );
  await nexus.expectAccessible();

  api.answer('GET /', { ...without, obstacle: 'integration' });
  await page.reload();
  await expect(page.getByRole('link', { name: 'Configurar GitHub' })).toBeVisible();

  api.answer('GET /', failure('unexpected', {}, 500));
  await page.reload();
  await expect(page.getByText('No se han podido buscar versiones')).toBeVisible();
  await nexus.expectAccessible();
  api.answer('GET /', upToDate);
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('button', { name: 'Volver a v0.9.0' })).toBeVisible();
});

test('warns when there is no way back', async ({ page }) => {
  await NexusApi.start(page, {
    'GET /': {
      ...outdated,
      available: { ...outdated.available, version: 'v2.0.0', reversible: false },
    },
  });
  await page.goto('/nexus');
  await page.getByRole('button', { name: 'Actualizar' }).click();
  await expect(page.getByRole('dialog')).toContainText('No disponible');
});

test('creates a version and deploys it later', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {
    'GET /': official,
    'GET /versions/next': nextVersion,
    'POST /versions': { version: 'v1.1.0' },
    'POST /deployments': { id: '9' },
    'GET /deployments/9': deployment(1),
  });
  await page.goto('/nexus');
  await expect(page.getByText('3 cambios').first()).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Crear versión' }).click();
  await expect(page.getByRole('radio', { name: 'Novedad v1.1.0' })).toBeChecked();
  await expect(checksOf(page)).toContainText('Todo en verde');
  await checksOf(page).click();
  await expect(page.getByText('v1.1.0 libre')).toBeVisible();
  await page.getByText('Añadir v1.1.0 a CHANGELOG.md').click();
  await expect(page.getByText('- Entrar con QR desde el móvil (#76)')).toBeVisible();
  await nexus.expectAccessible();

  api.answer('GET /', created);
  await page.getByRole('button', { name: 'Solo crear' }).click();
  await expect(page.locator('nx-toast-view').getByText('v1.1.0 creada')).toBeVisible();
  await expect(page.getByText('Sin desplegar').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Crear versión' })).toHaveCount(0);
  await nexus.expectAccessible();
  expect(api.requests).toContainEqual({
    route: 'POST /versions',
    body: { version: 'v1.1.0', commit: nextVersion.commit, deploy: false },
  });

  await page.getByRole('button', { name: 'Desplegar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Desplegar' }).click();
  await expect(page.getByText('Paso 2 de 5')).toBeVisible();
});

test('creates a version and deploys it at once', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {
    'GET /': official,
    'GET /versions/next': nextVersion,
    'POST /versions': { version: 'v2.0.0', deployment: { id: '9' } },
    'GET /deployments/9': deployment(1, { version: 'v2.0.0' }),
  });
  await page.goto('/nexus/new');
  await page.getByRole('radio', { name: 'Grande v2.0.0' }).check();
  await page.getByRole('button', { name: 'Crear y desplegar' }).click();
  const dialog = page.getByRole('dialog', { name: '¿Crear y desplegar v2.0.0?' });
  await expect(dialog).toContainText('No disponible');
  await dialog.getByRole('button', { name: 'Crear y desplegar' }).click();
  await expect(page.getByText('Crear v2.0.0')).toBeVisible();
  await expect(page.getByText('Paso 3 de 6')).toBeVisible();
  await nexus.expectAccessible();
  api.answer('GET /', { ...official, version: 'v2.0.0' });
  api.answer('GET /deployments/9', deployment(5, { version: 'v2.0.0', status: 'succeeded' }));
  await expect(page.locator('nx-toast-view').getByText('v2.0.0 desplegada')).toBeVisible();
  expect(api.requests.filter(({ route }) => route.startsWith('POST'))).toEqual([
    {
      route: 'POST /versions',
      body: { version: 'v2.0.0', commit: nextVersion.commit, deploy: true },
    },
  ]);
});

test('tells when a version is created and not deployed', async ({ page }) => {
  await NexusApi.start(page, {
    'GET /': created,
    'GET /versions/next': nextVersion,
    'POST /versions': {
      version: 'v1.1.0',
      problem: { code: 'deploymentInProgress', details: {} },
    },
  });
  await page.goto('/nexus/new');
  await page.getByRole('button', { name: 'Crear y desplegar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Crear y desplegar' }).click();
  await expect(
    page.getByText('v1.1.0 creada, sin desplegar. Ya hay otro despliegue en curso'),
  ).toBeVisible();
  await expect(page).toHaveURL('/nexus');
});

test('sends the code with the deployment', async ({ nexus, page }) => {
  const launches: (string | undefined)[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('/versions')) launches.push(request.headers()['x-identity']);
    expect(pathname).not.toBe('/api/account/confirmation');
  });
  const answers = [
    failure('confirmationRequired', {}, 403),
    failure('invalidCode', { reason: 'identity', attemptsLeft: 4 }, 401),
    () => ({ status: 201, body: { version: 'v1.1.0', deployment: { id: '9' } } }),
  ];
  await NexusApi.start(page, {
    'GET /': official,
    'GET /versions/next': nextVersion,
    'POST /versions': () => answers.shift()?.() ?? {},
    'GET /deployments/9': deployment(1),
  });
  await page.goto('/nexus/new');
  await page.getByRole('button', { name: 'Crear y desplegar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Crear y desplegar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirma que eres tú' });
  await dialog.getByLabel('Código').fill('111111');
  await expect(dialog).toContainText('Código incorrecto. Quedan 4 intentos');
  await nexus.expectAccessible();
  await dialog.getByLabel('Código').fill('222222');
  await expect(page).toHaveURL('/nexus/deployments/9?created=true');
  await expect(dialog).toBeHidden();
  expect(launches).toEqual([
    undefined,
    JSON.stringify({ method: 'app', code: '111111' }),
    JSON.stringify({ method: 'app', code: '222222' }),
  ]);
});

test('does not create a version that fails a check', async ({ nexus, page }) => {
  const [patch, minor, major] = nextVersion.versions;
  const api = await NexusApi.start(page, {
    'GET /versions/next': {
      ...nextVersion,
      ci: 'failed',
      versions: [{ ...patch, compatible: false }, { ...minor, compatible: false }, major],
    },
    'POST /versions': failure('repositoryChanged', {}, 409),
  });
  await page.goto('/nexus/new');
  await expect(checksOf(page)).toContainText('La CI ha fallado');
  await expect(page.getByRole('radio', { name: 'Grande v2.0.0' })).toBeChecked();
  await expect(page.getByText('Base de datos: quita datos')).toBeVisible();
  for (const name of ['Crear y desplegar', 'Solo crear']) {
    await expect(page.getByRole('button', { name })).toBeDisabled();
  }
  await nexus.expectAccessible();

  api.answer('GET /versions/next', nextVersion);
  await page.reload();
  await page.getByRole('button', { name: 'Solo crear' }).click();
  await expect(page.getByRole('alert')).toContainText('master ha cambiado');
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Volver a comprobar' }).click();
  await expect(page.getByRole('button', { name: 'Solo crear' })).toBeEnabled();
});

test('tells what Nexus is doing without looking for it', async ({ nexus, page }) => {
  await page.clock.install();
  const api = await NexusApi.start(page, {
    'GET /': official,
    'GET /activity': ciOnly('running'),
    'GET /versions/next': { ...nextVersion, ci: 'running' },
    'GET /ci': { current: ciRun('1', { jobs: ciJobs() }), others: [] },
  });
  await page.goto('/nexus');
  const bar = page.getByRole('region', { name: 'Estado de Nexus' });
  await expect(bar).toContainText('Ocupado · CI de master en curso');
  await expect(bar).toContainText('Quedan unos 11 min');
  await expect(bar.getByRole('progressbar')).toHaveAttribute('aria-valuenow', /^3[5-7]$/);
  await nexus.expectAccessible();

  api.answer('GET /activity', ciOnly('failed', { finishedAt: new Date(), failed: ['safari'] }));
  await page.clock.fastForward(10_000);
  await expect(bar).toContainText('Bloqueado · CI de master con fallos');
  await expect(bar).toContainText('Safari');
  await nexus.expectAccessible();
  await bar.getByRole('link').click();
  await expect(page).toHaveURL('/nexus/new');

  api.answer('GET /activity', ciOnly('passed', { finishedAt: new Date() }));
  await page.goBack();
  await expect(bar).toContainText('Libre');
  await expect(bar).toContainText('CI en verde');
  await expect(bar.getByRole('link')).toHaveCount(0);
  await nexus.expectAccessible();

  api.answer('GET /activity', failure('unexpected', {}, 500));
  await page.reload();
  await expect(bar).toContainText('Sin datos de la CI');
  await nexus.expectAccessible();
  api.answer('GET /activity', ciOnly('passed', { finishedAt: new Date() }));
  await bar.getByRole('button', { name: 'Reintentar' }).click();
  await expect(bar).toContainText('Libre');
});

test('stays on the page while a deployment started elsewhere goes on', async ({ nexus, page }) => {
  await page.clock.install();
  const api = await NexusApi.start(page, { 'GET /': created, 'GET /activity': deploying(2) });
  await page.goto('/nexus');
  const bar = page.getByRole('region', { name: 'Estado de Nexus' });
  await expect(bar).toContainText('Ocupado · Desplegando v1.1.0');
  await expect(bar).toContainText('Paso 3 de 5 · Quedan unos 2 min');
  await expect(page).toHaveURL('/nexus');
  await expect(page.getByRole('button', { name: 'Desplegar' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Volver a v0.9.0' })).toBeDisabled();
  await nexus.expectAccessible();

  api.answer('GET /activity', { deployment: null, ci: null });
  api.answer('GET /deployments/9', deployment(5, { status: 'succeeded' }));
  api.answer('GET /', { ...upToDate, official: true, version: 'v1.1.0' });
  await page.clock.fastForward(3_000);
  await expect(page.locator('nx-toast-view').getByText('v1.1.0 desplegada')).toBeVisible();
  await expect(bar).toContainText('Libre');

  api.answer('GET /activity', deploying(1, { version: 'v1.0.0', returning: true }));
  await page.reload();
  await expect(bar).toContainText('Volviendo a v1.0.0');
  api.answer('GET /activity', { deployment: null, ci: null });
  api.answer('GET /deployments/9', deployment(4, { status: 'failed' }));
  await page.clock.fastForward(3_000);
  await expect(page).toHaveURL('/nexus/deployments/9');
  await expect(page.getByRole('alert')).toBeVisible();
});

test('follows the CI, cuts it and repeats it', async ({ nexus, page }) => {
  test.slow();
  const waiting = { ...nextVersion, ci: 'running' };
  const running = { current: { ...ciRun('1'), jobs: ciJobs() }, others: [] };
  const api = await NexusApi.start(page, {
    'GET /versions/next': waiting,
    'GET /ci': running,
    'POST /ci/1/cancel': failure('providerRejected', {}, 502),
    'POST /ci/1/retry': {},
  });
  await page.goto('/nexus/new');
  await expect(checksOf(page)).toContainText('CI en curso · 1 de 3 trabajos');
  await expect(page.getByText('Quedan unos 11 min')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Progreso de la CI' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cortar CI' })).toBeHidden();
  await nexus.expectAccessible();
  await checksOf(page).click();
  await expect(page.getByRole('progressbar', { name: 'Progreso de la CI' })).toBeVisible();
  await expect(page.getByText(/^6 min \d+ s de 12 min$/)).toBeVisible();
  await nexus.expectAccessible();

  const dialog = page.getByRole('dialog', { name: '¿Cortar la CI de master?' });
  const cut = async () => {
    await page.getByRole('button', { name: 'Cortar CI' }).click();
    await expect(dialog).toContainText('Sin ella en verde no se puede crear v1.1.0');
    await dialog.getByRole('button', { name: 'Cortar CI' }).click();
  };
  await cut();
  await expect(page.getByText('GitHub no ha cortado la CI')).toBeVisible();

  api.answer('POST /ci/1/cancel', {});
  await cut();
  await expect(page.getByRole('button', { name: 'Cortando' })).toBeDisabled();
  api.answer('GET /versions/next', { ...nextVersion, ci: 'failed' });
  const status = 'cancelled';
  api.answer('GET /ci', {
    current: { ...ciRun('1', { status, finishedAt: new Date().toISOString() }), jobs: [] },
    others: [],
  });
  await expect(checksOf(page)).toContainText('CI cortada');
  await nexus.expectAccessible();

  await page.getByRole('button', { name: 'Repetir todo' }).click();
  await expect(page.getByRole('button', { name: 'Repetir todo' })).toBeDisabled();
  api.answer('GET /ci', {
    current: { ...ciRun('1', { status: 'queued', startedAt: new Date().toISOString() }), jobs: [] },
    others: [],
  });
  await expect(checksOf(page)).toContainText('CI en cola');
  await expect(page.getByText('Suele tardar 17 min')).toBeVisible();
  await expect(page.getByRole('button', { name: /al pasar la CI$/ })).toHaveCount(2);

  const passed = { status: 'passed', finishedAt: new Date().toISOString() };
  api.answer('GET /ci', { current: { ...ciRun('1', passed), jobs: [] }, others: [] });
  api.answer('GET /versions/next', nextVersion);
  await expect(checksOf(page)).toContainText('Todo en verde', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Crear y desplegar', exact: true })).toBeEnabled();
});

test('repeats only the job that was cut', async ({ nexus, page }) => {
  const cut = { isCut: true, isRetryable: true };
  const safari = ciJob('Safari 2', 'skipped', 16, 1, {
    ...cut,
    id: '22',
    steps: [
      ciJob('Set up job', 'succeeded', 16, 16),
      ciJob('Run npm ci', 'succeeded', 16, 15.8),
      ciJob('Run npm run e2e:safari', 'skipped', 15.5, 1, cut),
    ],
  });
  const green = [ciJob('api', 'succeeded', 16, 13), ciJob('Web 1', 'succeeded', 16, 10)];
  const ended = { status: 'cancelled', startedAt: ago(16), finishedAt: ago(1) };
  const api = await NexusApi.start(page, {
    'GET /versions/next': { ...nextVersion, ci: 'failed' },
    'GET /ci': { current: ciRun('1', { ...ended, jobs: [...green, safari] }), others: [] },
    'GET /ci/usual': {
      total: 420,
      jobs: { api: 180, 'Web 1': 360, 'Safari 2': 280 },
      steps: { 'Safari 2': { 'Run npm run e2e:safari': 240 } },
    },
    'POST /ci/1/jobs/22/retry': failure('providerRejected', {}, 502),
  });
  await page.goto('/nexus/new');
  const jobs = page.getByRole('list', { name: 'Trabajos' }).locator('> li');
  await expect(jobs).toHaveCount(3);
  await expect(jobs.first()).toContainText('Cortada · 15 min 00 s');
  const steps = page.getByRole('list', { name: 'Pasos de Safari 2' }).getByRole('listitem');
  await expect(steps).toHaveCount(2);
  await expect(steps.last()).toContainText('Suele 4 min');
  await expect(page.getByRole('button', { name: /^Repetir/ })).toHaveCount(2);
  await nexus.expectAccessible();
  await jobs.first().locator('summary').click();
  await expect(steps.first()).toBeHidden();

  const repeat = page.getByRole('button', { name: 'Repetir Safari 2' });
  await repeat.click();
  await expect(page.getByText('GitHub no ha repetido Safari 2')).toBeVisible();
  api.answer('POST /ci/1/jobs/22/retry', {});
  await repeat.click();
  await expect(repeat).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Repetir todo' })).toBeDisabled();
  const again = ciJob('Safari 2', 'running', 0.5, undefined, { id: '32' });
  api.answer('GET /ci', {
    current: ciRun('1', { startedAt: ago(0.5), jobs: [...green, again] }),
    others: [],
  });
  await expect(checksOf(page)).toContainText('CI en curso');
  await expect(page.getByText('Quedan unos 5 min')).toBeVisible();
  await expect(jobs.filter({ hasText: 'Web 1' })).toContainText('6 min 00 s');
  await expect(page.getByRole('button', { name: 'Cortar CI' })).toBeVisible();
  await nexus.expectAccessible();
});

test('cuts a CI that the version does not need', async ({ nexus, page }) => {
  const current = { ...ciRun('1'), jobs: ciJobs() };
  const other = ciRun('2', { title: 'Quitar el zoom', branch: 'fix/zoom' });
  const api = await NexusApi.start(page, {
    'GET /versions/next': { ...nextVersion, ci: 'running' },
    'GET /ci': { current, others: [other] },
    'POST /ci/2/cancel': {},
    'POST /ci/2/retry': {},
  });
  await page.goto('/nexus/new');
  await expect(page.getByRole('heading', { name: 'Otras CI en marcha' })).toBeVisible();
  await expect(page.getByText('fix/zoom')).toBeVisible();
  await nexus.expectAccessible();
  api.answer('GET /ci', { current, others: [] });
  await page.getByRole('button', { name: 'Cortar la CI de Quitar el zoom' }).click();
  await expect(page.getByText('Cortada')).toBeVisible();
  await expect(checksOf(page)).toContainText('CI en curso');
  expect(api.requests.map(({ route }) => route)).toContain('POST /ci/2/cancel');
  expect(api.requests.map(({ route }) => route)).not.toContain('POST /ci/1/cancel');

  await page.getByRole('button', { name: 'Repetir la CI de Quitar el zoom' }).click();
  api.answer('GET /ci', { current, others: [other] });
  await expect(page.getByRole('button', { name: 'Cortar la CI de Quitar el zoom' })).toBeEnabled();
});
