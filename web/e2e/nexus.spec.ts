import { expect, PASSWORD, test } from './fixtures';
import {
  ciJobs,
  ciRun,
  created,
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
  await expect(page.getByText('v1.1.0 libre')).toBeVisible();
  await nexus.expectAccessible();

  api.answer('GET /', created);
  await page.getByRole('button', { name: 'Solo crear' }).click();
  await expect(page.getByText('v1.1.0 creada', { exact: true })).toBeVisible();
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
  await expect(page.getByText('v2.0.0 desplegada')).toBeVisible();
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
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialog).toContainText('Código incorrecto. Quedan 4 intentos');
  await nexus.expectAccessible();
  await dialog.getByLabel('Código').fill('222222');
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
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
  await expect(page.getByText('La CI ha fallado')).toBeVisible();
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

test('follows the CI, cuts it and repeats it', async ({ nexus, page }) => {
  test.slow();
  const waiting = { ...nextVersion, ci: 'running' };
  const running = { current: { ...ciRun('1'), jobs: ciJobs }, others: [] };
  const api = await NexusApi.start(page, {
    'GET /versions/next': waiting,
    'GET /ci': running,
    'POST /ci/1/cancel': failure('providerRejected', {}, 502),
    'POST /ci/1/retry': {},
  });
  await page.goto('/nexus/new');
  await expect(page.getByText('CI en curso')).toBeVisible();
  await expect(page.getByText('Quedan unos 11 min')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Progreso de la CI' })).toBeVisible();
  await expect(page.getByText(/^6 min \d+ s de 12 min$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Crear y desplegar' })).toBeDisabled();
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
  await expect(page.getByText('CI cortada')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('button', { name: 'Repetir CI' }).click();
  await expect(page.getByRole('button', { name: 'Repetir CI' })).toBeDisabled();
  api.answer('GET /ci', {
    current: { ...ciRun('1', { status: 'queued', startedAt: new Date().toISOString() }), jobs: [] },
    others: [],
  });
  await expect(page.getByText('CI en cola')).toBeVisible();
  await expect(page.getByText('Suele tardar 17 min')).toBeVisible();

  const passed = { status: 'passed', finishedAt: new Date().toISOString() };
  api.answer('GET /ci', { current: { ...ciRun('1', passed), jobs: [] }, others: [] });
  api.answer('GET /versions/next', nextVersion);
  await expect(page.getByText('CI en verde')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Crear y desplegar' })).toBeEnabled();
});

test('cuts a CI that the version does not need', async ({ nexus, page }) => {
  const current = { ...ciRun('1'), jobs: ciJobs };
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
  await expect(page.getByText('CI en curso')).toBeVisible();
  expect(api.requests.map(({ route }) => route)).toContain('POST /ci/2/cancel');
  expect(api.requests.map(({ route }) => route)).not.toContain('POST /ci/1/cancel');

  await page.getByRole('button', { name: 'Repetir la CI de Quitar el zoom' }).click();
  api.answer('GET /ci', { current, others: [other] });
  await expect(page.getByRole('button', { name: 'Cortar la CI de Quitar el zoom' })).toBeEnabled();
});

test('lists the published versions with their changes', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, { 'GET /': created });
  await page.goto('/nexus');
  const list = page.locator('.version-list');
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(list.getByRole('listitem').first()).toContainText('Sin desplegar');
  await expect(list.getByRole('listitem').nth(1)).toContainText('Instalada');

  await page.getByRole('link', { name: 'Ver todas' }).click();
  await expect(page).toHaveURL('/nexus/versions');
  await expect(page.getByText('Entrar con QR desde el móvil').first()).toBeVisible();
  await nexus.expectAccessible();

  api.answer('GET /', { ...official, obstacle: 'unavailable', versions: [] });
  await page.reload();
  await expect(page.getByText('No se han podido cargar')).toBeVisible();
  api.answer('GET /', created);
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'v0.9.0' })).toBeVisible();
});
