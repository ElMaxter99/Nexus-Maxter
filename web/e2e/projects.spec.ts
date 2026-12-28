import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const button = (page: Page, name: string) => page.locator('button:visible', { hasText: name });
const title = (page: Page, name: string) => page.getByRole('heading', { name, level: 1 });

async function enter(nexus: Nexus, role?: 'superadmin') {
  const account = await nexus.account({
    username: 'ana',
    password: PASSWORD,
    secondFactor: 'app',
    role,
  });
  await nexus.signIn(account);
  return account;
}

async function openShop(nexus: Nexus, page: Page) {
  const { id } = await enter(nexus);
  const project = await (await page.request.post(`/test/shop/${id}`)).text();
  const { components } = await (await page.request.get(`/api/projects/${project}`)).json();
  const component = (name: string) =>
    components.find((component: { name: string }) => component.name === name).id as string;
  return { project, component };
}

test('creates, renames and removes a project', async ({ nexus, page }) => {
  await enter(nexus);
  await expect(page.getByRole('heading', { name: 'Sin proyectos' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Crear proyecto' }).click();
  await page.getByLabel('Nombre').fill('Tienda');
  await nexus.expectAccessible();
  await button(page, 'Crear').click();
  await expect(title(page, 'Tienda')).toBeVisible();
  await nexus.expectAccessible();

  const path = new URL(page.url()).pathname;
  await page.goto('/projects/new');
  await page.getByLabel('Nombre').fill('Tienda');
  await button(page, 'Crear').click();
  await expect(page.getByText('Ya existe un proyecto con ese nombre')).toBeVisible();

  await page.goto(`${path}/settings`);
  await page.getByLabel('Nombre').fill('Tienda nueva');
  await button(page, 'Guardar').click();
  await expect(title(page, 'Tienda nueva')).toBeVisible();

  await page.goto(`${path}/settings`);
  await button(page, 'Quitar proyecto').click();
  const dialog = page.getByRole('dialog', { name: 'Quitar Tienda nueva' });
  await expect(dialog).toBeVisible();
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Quitar' }).click();
  await expect(page.getByText('Tienda nueva quitado')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sin proyectos' })).toBeVisible();
});

test('shows a project and each of its components', async ({ nexus, page }) => {
  const { project, component } = await openShop(nexus, page);
  await page.goto('/projects');
  await expect(page.getByRole('link', { name: /Tienda/ })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: /Tienda/ }).click();
  await expect(title(page, 'Tienda')).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await nexus.expectAccessible();

  for (const name of ['Web', 'API', 'App', 'Panel']) {
    await page.goto(`/components/${component(name)}`);
    await expect(title(page, name)).toBeVisible();
    await expect(page.locator('.skeleton')).toHaveCount(0);
    await nexus.expectAccessible();
  }
  await page.goto(`/components/${component('Web')}`);
  await expect(page.getByRole('button', { name: 'Pasar a PRO' })).toBeVisible();

  await page.goto(`/projects/${project}/settings`);
  await expect(page.getByLabel('Nombre')).toHaveValue('Tienda');
});

test('renames and removes a component', async ({ nexus, page }) => {
  const { component } = await openShop(nexus, page);
  await page.goto(`/components/${component('API')}/settings`);
  await expect(page.getByLabel('Nombre')).toHaveValue('API');
  await expect(page.getByRole('heading', { name: 'Workflows' })).toHaveCount(0);
  await nexus.expectAccessible();
  await page.getByLabel('Nombre').fill('Web');
  await button(page, 'Guardar').click();
  await expect(page.getByText('Ya hay un componente con ese nombre')).toBeVisible();
  await page.getByLabel('Nombre').fill('Pedidos');
  await button(page, 'Guardar').click();
  await expect(title(page, 'Pedidos')).toBeVisible();

  await page.goto(`/components/${component('API')}/settings`);
  await button(page, 'Quitar componente').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar' }).click();
  await expect(title(page, 'Tienda')).toBeVisible();
  await expect(page.getByRole('link', { name: /Pedidos/ })).toHaveCount(0);
});

test('adds libraries one by one and retries the one that fails', async ({ nexus, page }) => {
  const { project } = await openShop(nexus, page);
  await page.goto(`/projects/${project}/libraries/new`);
  const add = button(page, 'Añadir');
  await expect(add).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Seleccionar todas' }).check();
  await expect(add).toBeEnabled();
  await nexus.expectAccessible();
  await page.route(
    '**/api/projects/*/components',
    (route) =>
      route.fulfill({ status: 502, json: { code: 'providerRejected', reason: 'unreachable' } }),
    { times: 1 },
  );
  await add.click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByText('npm no responde')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: /^Reintentar/ }).click();
  await expect(page.getByRole('heading', { name: 'Componente añadido' })).toBeVisible();
  await page.getByRole('link', { name: 'Ir al proyecto' }).click();
  await expect(title(page, 'Tienda')).toBeVisible();
});

test('lists the libraries and who uses each one', async ({ nexus, page }) => {
  await openShop(nexus, page);
  await page.goto('/libraries');
  await expect(page.locator('.skeleton')).toHaveCount(0);
  await nexus.expectAccessible();
  await page.getByRole('link', { name: /@tienda\/botones/ }).click();
  await expect(title(page, '@tienda/botones')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Quién la usa' })).toBeVisible();
  await expect(page.locator('.skeleton')).toHaveCount(0);
  await nexus.expectAccessible();
});

test('shows the workflows of a library and removes it', async ({ nexus, page }) => {
  await openShop(nexus, page);
  let answer: object | null = null;
  await page.route('**/api/setup/components/*', (route) =>
    answer
      ? route.fulfill({ json: answer })
      : route.fulfill({ status: 502, json: { code: 'providerRejected', reason: 'unreachable' } }),
  );
  await page.goto('/libraries');
  await page.getByRole('link', { name: /@tienda\/botones/ }).click();
  await page.locator('.page-header').getByRole('link', { name: 'Ajustes', exact: true }).click();
  await expect(title(page, 'Ajustes de @tienda/botones')).toBeVisible();
  const workflows = page.getByRole('link', { name: /Librería npm/ });
  await expect(workflows).toContainText('Sin datos');
  await nexus.expectAccessible();

  answer = { template: { id: 'npm', version: 2 }, installed: 1 };
  await page.reload();
  await expect(workflows).toContainText('Versión 1');
  await expect(workflows).toContainText('Versión 2');
  await expect(workflows).toHaveAttribute('href', /\/components\/[^/]+\/workflows$/);
  await nexus.expectAccessible();

  answer = { template: { id: 'npm', version: 2 }, installed: 2 };
  await page.reload();
  await expect(workflows).toContainText('Al día');

  await button(page, 'Quitar librería').click();
  await expect(page.getByText('GitHub y npm siguen igual.')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar' }).click();
  await expect(page.getByText('@tienda/botones quitada')).toBeVisible();
  await expect(title(page, 'Librerías')).toBeVisible();
  await expect(page.getByRole('link', { name: /@tienda\/botones/ })).toHaveCount(0);
});

test('connects a provider and keeps the ones in use', async ({ nexus, page }) => {
  await enter(nexus);
  await page.goto('/connections/render/connect');
  const key = page.getByLabel('Clave de Render', { exact: true });
  await key.fill('rnd_mala');
  await button(page, 'Conectar').click();
  await expect(page.getByText('Render no acepta esta clave')).toBeVisible();
  await nexus.expectAccessible();
  await key.fill('rnd_buena');
  await button(page, 'Conectar').click();
  await expect(page.getByText('Render conectado')).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/connections$/);
  await page.goto('/connections/render');
  await expect(page.getByRole('button', { name: 'Desconectar' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Desconectar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Desconectar' }).click();
  await expect(page).toHaveURL(/\/settings\/connections$/);
});

test('changes the Vercel token before and after it expires', async ({ nexus, page }) => {
  await enter(nexus);
  const connect = (token: string) =>
    page.evaluate(
      async (body) =>
        (
          await fetch('/api/connections/vercel/token', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body,
          })
        ).status,
      JSON.stringify({ token }),
    );
  expect(await connect('vcp_3')).toBe(200);
  await page.goto('/settings/connections');
  await expect(page.getByRole('link', { name: /Vercel/ })).toContainText('Quedan 3 días');
  await nexus.expectAccessible();
  await page.goto('/settings/alerts');
  await expect(page.getByRole('switch', { name: 'Tokens y conexiones' })).toBeChecked();
  await nexus.expectAccessible();
  await page.goto('/projects');
  await expect(page.getByRole('status').filter({ hasText: 'Token de Vercel' })).toContainText(
    'Quedan 3 días',
  );
  await nexus.expectAccessible();

  expect(await connect('vcp_-1')).toBe(200);
  await page.goto('/projects');
  await expect(page.getByRole('alert')).toContainText('Caducado');
  await nexus.expectAccessible();
  await page.goto('/connections/vercel');
  await expect(page.getByText('Caducó')).toBeVisible();
  await expect(page.getByText('Cambiar proyectos en Vercel')).toHaveCount(0);
  await nexus.expectAccessible();

  await page.getByRole('link', { name: 'Cambiar token' }).click();
  await expect(title(page, 'Cambiar token')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Token de Vercel', { exact: true }).fill('vcp_malo');
  await button(page, 'Guardar').click();
  await expect(page.getByText('Vercel no acepta este token')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Token de Vercel', { exact: true }).fill('vcp_90');
  await button(page, 'Guardar').click();
  await expect(title(page, 'Vercel')).toBeVisible();
  await expect(page.locator('.toast')).toContainText(/Token guardado\s*90 días/);
  await expect(page.getByText('Quedan', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Cambiar token' })).toBeVisible();
  await nexus.expectAccessible();
  await page.goto('/projects');
  await expect(title(page, 'Proyectos')).toBeVisible();
  await expect(page.getByText('Token de Vercel')).toHaveCount(0);

  expect(await connect('vcp_eterno')).toBe(200);
  await page.goto('/connections/vercel');
  await expect(page.getByText('Nunca')).toBeVisible();
});

test('does not disconnect what a component uses', async ({ nexus, page }) => {
  await openShop(nexus, page);
  await page.goto('/settings/alerts');
  await expect(page.getByRole('switch', { name: 'Fallos en PRO' })).toBeChecked();
  await expect(page.locator('.skeleton')).toHaveCount(0);
  await nexus.expectAccessible();
  for (const provider of ['github', 'vercel', 'render', 'npm']) {
    await page.goto(`/connections/${provider}`);
    await expect(page.getByRole('button', { name: 'Desconectar' })).toBeVisible();
    await nexus.expectAccessible();
  }
  await page.goto('/connections/vercel');
  await page.getByRole('button', { name: 'Desconectar' }).click();
  await expect(page.getByRole('dialog', { name: 'Vercel está en uso' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('offers to retry when the projects do not load', async ({ nexus, page }) => {
  await enter(nexus);
  await page.route('**/api/projects', (route) => route.fulfill({ status: 500 }), { times: 1 });
  await page.goto('/projects');
  await expect(page.getByText('No se han podido cargar')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('heading', { name: 'Sin proyectos' })).toBeVisible();
});

test('shows the integrations to the superadmin only', async ({ nexus, page }) => {
  await enter(nexus, 'superadmin');
  await page.goto('/integrations');
  await expect(page.getByRole('main').getByRole('listitem')).toContainText([
    /GitHub.*App de Nexus/s,
    /Vercel.*Integración de Nexus/s,
  ]);
  await nexus.expectAccessible();
  await page.goto('/integrations/github');
  await expect(title(page, 'GitHub')).toBeVisible();
  await expect(page.locator('.skeleton')).toHaveCount(0);
  await nexus.expectAccessible();
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/users$/);
});
