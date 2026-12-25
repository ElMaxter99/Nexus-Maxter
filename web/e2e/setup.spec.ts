import type { Page } from '@playwright/test';
import nacl from 'tweetnacl';
import { sealNonce } from '../src/app/setup/seal';
import { expect, type Nexus, PASSWORD, test } from './fixtures';
import {
  componentSetup,
  currentWorkflows,
  failure,
  inspection,
  keys,
  preview,
  SetupApi,
  withWorkflows,
} from './setup-api';

const wizard = '/projects/p1/components/new';

async function enter(nexus: Nexus) {
  const account = { username: 'ana', password: PASSWORD, secondFactor: 'app' as const };
  await nexus.signIn(await nexus.account(account));
}

const next = (page: Page) => page.getByRole('button', { name: 'Siguiente' }).click();

async function chooseRepository(page: Page, type: string, name = 'tienda-api') {
  await page.goto(`${wizard}?type=${type}`);
  await page.getByRole('radio', { name }).check({ force: true });
  await next(page);
}

async function look(page: Page, name: string) {
  const directory = process.env['SCREENSHOTS'];
  if (!directory) return;
  const device = (page.viewportSize()?.width ?? 0) < 768 ? 'movil' : 'escritorio';
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${directory}/${name}-${device}.png`, fullPage: true });
}

test('shows every repository at full size', async ({ page, nexus }) => {
  await enter(nexus);
  await SetupApi.start(page, {
    'GET /connections/github/repositories': Array.from({ length: 12 }, (_, index) => ({
      name: `acme/tienda-${index + 1}`,
      private: true,
      defaultBranch: 'main',
    })),
  });
  await page.goto(`${wizard}?type=server`);
  const list = page.getByRole('radiogroup', { name: 'Repositorio' });
  await expect(list.getByRole('radio')).toHaveCount(12);
  const clipped = await list.evaluate((element) => element.scrollHeight > element.clientHeight);
  expect(clipped).toBe(false);
  const search = await page.getByLabel('Repositorio', { exact: true }).first().boundingBox();
  expect(search?.width).toBeGreaterThan(300);
  expect(search?.height).toBeGreaterThanOrEqual(44);
  await look(page, '00-repositorios');
});

test('sets up a server from the template', async ({ page, nexus }) => {
  await enter(nexus);
  const api = await SetupApi.start(page);
  await page.goto(wizard);
  await expect(page.getByRole('link', { name: /Servidor con Docker/ })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '01-tipo');

  await page.getByRole('link', { name: /Servidor con Docker/ }).click();
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await page.getByLabel('Repositorio', { exact: true }).first().fill('api');
  await expect(page.getByRole('radio')).toHaveCount(1);
  await page.getByRole('radio', { name: /tienda-api/ }).check({ force: true });
  await nexus.expectAccessible();
  await look(page, '02-repositorio');

  await next(page);
  await expect(page.getByText('nexus-deploy-pro.yml')).toBeVisible();
  await expect(page.getByText('ci.yml')).toBeHidden();
  await nexus.expectAccessible();
  await look(page, '03-archivos');

  await next(page);
  await expect(page.getByLabel('Nombre')).toHaveValue('tienda-api');
  await page.getByLabel('Nombre').fill('Tienda-App');
  await expect(page.getByText('Ya hay un componente con ese nombre')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await page.getByLabel('Nombre').fill('tienda-api');
  const pro = page.getByRole('region', { name: 'PRO' });
  await pro.getByLabel('Dirección').fill('https://tienda.example.com');
  await pro.getByRole('switch', { name: 'Aprobación manual' }).click();
  await page.getByRole('button', { name: 'Quitar PRE' }).click();
  await expect(page.getByRole('region', { name: 'PRE' })).toBeHidden();
  await page.getByRole('button', { name: 'Añadir entorno' }).click();
  await expect(page.getByRole('region', { name: 'PRE' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '04-entornos');

  await next(page);
  await expect(page.getByRole('button', { name: 'Crear PR' })).toBeDisabled();
  await nexus.expectAccessible();
  await look(page, '05-secretos');
  await page.getByRole('button', { name: 'Añadir NEXUS_ENV_PRO' }).click();
  await page.getByLabel('Valor', { exact: true }).fill('CLAVE=ñ');
  await nexus.expectAccessible();
  await look(page, '06-secreto');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  const [secret] = api.sent('PUT /setup/secrets');
  const sealed = Buffer.from(String(secret?.['encryptedValue']), 'base64');
  const sender = new Uint8Array(sealed.subarray(0, 32));
  const nonce = sealNonce(sender, keys.publicKey);
  const opened = nacl.box.open(new Uint8Array(sealed.subarray(32)), nonce, sender, keys.secretKey);
  expect(Buffer.from(opened ?? []).toString()).toBe('CLAVE=ñ');
  expect(JSON.stringify(api.requests)).not.toContain('CLAVE=');

  await page.getByRole('button', { name: 'Crear PR' }).click();
  await expect(page.getByRole('heading', { name: 'PR abierta' })).toBeVisible();
  await expect(page.getByText('#24 · 2 archivos')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver PR en GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/tienda-api/pull/24',
  );
  await nexus.expectAccessible();
  await look(page, '07-pr');

  const settings = {
    environments: {
      pre: { branch: 'develop', directory: 'apps/tienda-api/pre' },
      pro: { url: 'https://tienda.example.com', directory: 'apps/tienda-api/prod' },
    },
  };
  expect(api.sent('POST /setup/pull-request')).toEqual([
    { repository: 'acme/tienda-api', template: 'server', settings, replace: [] },
  ]);
  const [component] = api.sent('POST /projects/p1/components');
  expect(component).toMatchObject({
    target: 'server',
    name: 'tienda-api',
    templateSettings: settings,
    environments: [
      { name: 'pre', workflow: 'deploy-pre.yml', requiresApproval: true },
      { name: 'pro', url: 'https://tienda.example.com', requiresApproval: false },
    ],
  });
});

test('keeps the workflows a repository already has', async ({ page, nexus }) => {
  await enter(nexus);
  const api = await SetupApi.start(page, { 'POST /setup/inspection': withWorkflows });
  await chooseRepository(page, 'server');
  await expect(page.getByRole('radio', { name: /Usar los actuales/ })).toBeChecked();
  await expect(page.getByText('Solo tags')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '08-actuales');
  await next(page);
  await expect(page.getByLabel('Carpeta')).toBeHidden();
  await nexus.expectAccessible();
  await look(page, '09-entornos-actuales');
  await next(page);
  await expect(page.getByText('Guardado')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '10-secretos-actuales');
  await page.getByRole('button', { name: 'Añadir', exact: true }).click();
  await expect(page.getByText('tienda-api añadido')).toBeVisible();

  const [component] = api.sent('POST /projects/p1/components');
  expect(component).not.toHaveProperty('templateSettings');
  expect(component?.['environments']).toMatchObject([
    { name: 'pre', workflow: 'deploy-pre.yml', workflowAccepts: 'ref' },
    { name: 'pro', workflow: 'deploy-prod.yml', workflowInput: 'tag', workflowAccepts: 'tag' },
  ]);
  expect(api.sent('POST /setup/pull-request')).toEqual([]);
});

test('lets workflows be assigned when their names say nothing', async ({ page, nexus }) => {
  await enter(nexus);
  await SetupApi.start(page, {
    'POST /setup/inspection': { ...withWorkflows, environments: {} },
  });
  await chooseRepository(page, 'server');
  await page.getByRole('radio', { name: /Usar los actuales/ }).check({ force: true });
  await next(page);
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await page.getByRole('button', { name: 'Añadir entorno' }).click();
  await page.getByRole('button', { name: 'Añadir entorno' }).click();
  const pro = page.getByRole('region', { name: 'PRO' });
  await expect(pro.getByLabel('Workflow')).toHaveValue(currentWorkflows[1]?.file ?? '');
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
});

test('asks before replacing files edited by hand', async ({ page, nexus }) => {
  await enter(nexus);
  const path = '.github/workflows/nexus-deploy-pre.yml';
  const api = await SetupApi.start(page, {
    'POST /setup/preview': (request) => {
      const written = request.postDataJSON().replace?.includes(path) ?? false;
      const files = [{ path, state: 'edited', written }, ...preview.files.slice(2)];
      return { body: { ...preview, files, secrets: [] } };
    },
  });
  await chooseRepository(page, 'server');
  await next(page);
  await next(page);
  await expect(page.getByRole('heading', { name: 'Sin secretos' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Conservar' })).toBeChecked();
  await nexus.expectAccessible();
  await look(page, '11-editado');
  await page.getByRole('radio', { name: 'Sustituir' }).check();
  await expect(page.getByRole('button', { name: 'Crear PR' })).toBeEnabled();
  expect(api.sent('POST /setup/preview').at(-1)).toMatchObject({ replace: [path] });
});

test('says what a repository lacks', async ({ page, nexus }) => {
  await enter(nexus);
  const obstacles = [{ code: 'missingFile', path: 'Dockerfile' }];
  const api = await SetupApi.start(page, {
    'POST /setup/inspection': { ...inspection, obstacles, files: [] },
  });
  await chooseRepository(page, 'server');
  await expect(page.getByText('Falta Dockerfile en main')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '12-falta');
  api.answer('POST /setup/inspection', inspection);
  await page.getByRole('button', { name: 'Volver a comprobar' }).click();
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeEnabled();

  api.answer('POST /setup/inspection', {
    ...inspection,
    obstacles: [{ code: 'publicRepository' }],
  });
  await chooseRepository(page, 'server', 'tienda-web');
  await expect(page.getByText('El servidor solo admite repositorios privados')).toBeVisible();
  await look(page, '13-publico');
  await page.getByRole('button', { name: 'Elegir otro' }).click();
  await expect(page.getByLabel('Cuenta')).toBeVisible();
});

test('shows the review step by step', async ({ page, nexus }) => {
  await enter(nexus);
  await SetupApi.start(page, { 'POST /setup/inspection': 'pending' });
  await chooseRepository(page, 'server');
  await expect(page.getByText('Permisos Correcto')).toBeVisible();
  await expect(page.getByText('Archivos En curso')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await nexus.expectAccessible();
  await look(page, '14-revisando');
});

test('recovers when GitHub refuses the pull request', async ({ page, nexus }) => {
  await enter(nexus);
  const api = await SetupApi.start(page, {
    'POST /setup/preview': { ...preview, secrets: [] },
    'POST /setup/branch': failure('providerRejected', { reason: 'permissions' }),
  });
  await chooseRepository(page, 'server');
  await next(page);
  await next(page);
  await page.getByRole('button', { name: 'Crear PR' }).click();
  await expect(page.getByText('Falta permiso para escribir en el repositorio')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Dar permiso' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '15-sin-permiso');
  api.answer('POST /setup/branch', { branch: 'nexus/setup', files: 2 });
  api.answer('POST /setup/pull-request', 'pending');
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('PR En curso')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Creando PR' })).toBeDisabled();
  await look(page, '16-creando');
  expect(api.sent('POST /projects/p1/components')).toEqual([]);
});

test('covers what can go wrong with the repositories', async ({ page, nexus }) => {
  await enter(nexus);
  const route = 'GET /connections/github/repositories';
  const api = await SetupApi.start(page, { [route]: failure('providerRejected') });
  await page.goto(`${wizard}?type=server`);
  await expect(page.getByRole('heading', { name: 'GitHub no responde' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '17-github-no-responde');
  api.answer(route, []);
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Elegir repositorios en GitHub' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '18-sin-resultados');
  api.answer(route, failure('notFound', {}, 404));
  await page.reload();
  await expect(page.getByRole('link', { name: 'Conectar GitHub' })).toBeVisible();
  await look(page, '19-github-sin-conectar');
  api.answer(route, 'pending');
  await page.reload();
  await expect(page.locator('.skeleton').first()).toBeVisible();
  await look(page, '20-cargando');
});

test('adds a mobile app', async ({ page, nexus }) => {
  await enter(nexus);
  const files = ['android/gradlew', 'ios/App/App/Info.plist'];
  const api = await SetupApi.start(page, {
    'POST /setup/inspection': { ...inspection, files },
    'POST /setup/preview': { ...preview, secrets: [] },
  });
  await chooseRepository(page, 'mobile');
  await next(page);
  await page.getByRole('switch', { name: 'iOS' }).click();
  await nexus.expectAccessible();
  await look(page, '21-movil');
  await next(page);
  await page.getByRole('button', { name: 'Crear PR' }).click();
  await expect(page.getByRole('heading', { name: 'PR abierta' })).toBeVisible();
  expect(api.sent('POST /setup/pull-request')[0]).toMatchObject({
    template: 'mobile',
    settings: { ios: false, environments: { pre: { script: 'build:pre' } } },
  });
});

test('adds a Vercel project', async ({ page, nexus }) => {
  await enter(nexus);
  const api = await SetupApi.start(page);
  await chooseRepository(page, 'vercel', 'tienda-web');
  await expect(page.getByRole('radio')).toHaveCount(1);
  await page.getByLabel('Rama').nth(1).selectOption('develop');
  await nexus.expectAccessible();
  await look(page, '22-vercel');
  await page.getByRole('button', { name: 'Añadir' }).click();
  await expect(page.getByText('tienda-web añadido')).toBeVisible();
  expect(api.sent('POST /projects/p1/components')).toEqual([
    {
      target: 'vercel',
      name: 'tienda-web',
      externalId: 'v1',
      environments: [
        { name: 'pro', branch: 'main' },
        { name: 'pre', branch: 'develop' },
      ],
    },
  ]);
});

test('adds a Render service', async ({ page, nexus }) => {
  await enter(nexus);
  const route = 'GET /connections/render/services';
  const api = await SetupApi.start(page, { [route]: failure('notFound', {}, 404) });
  await page.goto(`${wizard}?type=render`);
  await expect(page.getByRole('link', { name: 'Conectar Render' })).toBeVisible();
  await look(page, '23-render-sin-conectar');
  api.answer(route, []);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sin servicios en Render' })).toBeVisible();
  api.answer(route, [
    { id: 'r1', name: 'tareas', repository: 'acme/tareas', branch: 'main' },
    { id: 'r2', name: 'correo', repository: 'acme/correo', branch: 'main' },
  ]);
  await page.reload();
  await page.getByRole('radio', { name: /correo/ }).check({ force: true });
  await expect(page.getByLabel('Nombre')).toHaveValue('correo');
  await nexus.expectAccessible();
  await look(page, '24-render');
  api.answer('POST /projects/p1/components', failure('nameTaken', {}, 409));
  await page.getByRole('button', { name: 'Añadir' }).click();
  await expect(page.getByText('Ya hay un componente con ese nombre')).toBeVisible();
});

test('updates the workflows of a component', async ({ page, nexus }) => {
  await enter(nexus);
  const [ci, , pro] = preview.files;
  const files = [ci, { ...pro, state: 'changed' }];
  const api = await SetupApi.start(page, {
    'POST /setup/preview': { ...preview, files, secrets: [] },
  });
  await page.goto('/components/c1/workflows');
  await expect(page.getByText('Servidor con Docker · Versión 2')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '25-actualizar');
  await page.getByRole('button', { name: 'Crear PR' }).click();
  await expect(page.getByRole('heading', { name: 'PR abierta' })).toBeVisible();

  api.answer('GET /setup/components/c1', {
    ...componentSetup,
    template: { id: 'npm', version: 1 },
    settings: { approval: true },
  });
  await page.goto('/components/c1/workflows');
  const back = page.locator('.crumb');
  await expect(back).toHaveText('Ajustes de tienda-api');
  await expect(back).toHaveAttribute('href', '/libraries/c1/settings');
  await expect(page.locator('.nav [aria-current="page"]')).toContainText('Librerías');
  await page.getByRole('switch', { name: 'Aprobar en npm' }).click();
  await expect
    .poll(() => api.sent('POST /setup/preview').at(-1))
    .toMatchObject({ template: 'npm', settings: { approval: false } });
  await nexus.expectAccessible();
  await look(page, '26-npm');
});

test('chooses the workflow of a component without a template', async ({ page, nexus }) => {
  await enter(nexus);
  const api = await SetupApi.start(page, {
    'GET /components/c1': {
      ...componentSetup.component,
      target: 'server',
      repository: 'acme/tienda-api',
      usesTemplate: false,
      environments: [
        { name: 'pre', branch: 'develop', workflow: 'deploy-pre.yml' },
        { name: 'pro', branch: 'main', workflow: null },
      ],
    },
    'POST /setup/inspection': withWorkflows,
    'PUT /components/c1': () => ({ status: 204 }),
  });
  await page.goto('/components/c1/settings');
  const pro = page.getByLabel('Workflow').first();
  const pre = page.getByLabel('Workflow').last();
  await expect(pre).toHaveValue('deploy-pre.yml');
  await expect(pro.locator('option:checked')).toHaveText('Elegir');
  await expect(pro).toBeEnabled();
  await nexus.expectAccessible();
  await look(page, '28-elegir-workflow');
  await pro.selectOption('deploy-prod.yml');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('tienda-api guardado')).toBeVisible();
  expect(api.sent('PUT /components/c1')).toEqual([
    {
      name: 'tienda-api',
      environments: [
        {
          name: 'pro',
          branch: 'main',
          workflow: 'deploy-prod.yml',
          workflowInput: 'tag',
          workflowAccepts: 'tag',
        },
      ],
    },
  ]);
});

test('offers the newer workflows in the settings of a component', async ({ page, nexus }) => {
  await enter(nexus);
  await SetupApi.start(page, {
    'GET /components/c1': {
      ...componentSetup.component,
      target: 'server',
      repository: 'acme/tienda-api',
      usesTemplate: true,
      environments: [{ name: 'pro', branch: 'main' }],
    },
  });
  await page.goto('/components/c1/settings');
  const workflows = page.getByRole('link', { name: /Servidor con Docker/ });
  await expect(workflows).toContainText('Versión 1');
  await expect(workflows).toContainText('Versión 2');
  await nexus.expectAccessible();
  await look(page, '27-ajustes');
  await workflows.click();
  await expect(page.getByRole('heading', { name: 'Actualizar workflows' })).toBeVisible();
});
