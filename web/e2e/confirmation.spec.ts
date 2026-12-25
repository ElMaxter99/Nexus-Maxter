import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';
import { preview, SetupApi, withWorkflows } from './setup-api';

const wizard = '/projects/p1/components/new';
const saved = {
  ...preview,
  secrets: preview.secrets.map((secret) => ({ ...secret, saved: true })),
};

async function enter(nexus: Nexus) {
  const account = await nexus.account({
    username: 'ana',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await nexus.signIn(account);
  return account.username;
}

function unconfirmed(body?: object) {
  let asked = false;
  return () => {
    if (asked) return body ? { body } : { status: 204 };
    asked = true;
    return { status: 403, body: { code: 'confirmationRequired' } };
  };
}

const asking = (page: Page) => page.getByRole('dialog', { name: 'Confirma que eres tú' });

async function cancel(page: Page) {
  await asking(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(asking(page)).toBeHidden();
}

async function confirm(nexus: Nexus, username: string) {
  const dialog = asking(nexus.page);
  await expect(dialog).toBeVisible();
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Recibir código por correo' }).click();
  await expect(dialog.getByRole('button', { name: /Reenviar en/ })).toBeVisible();
  await dialog.getByLabel('Código').fill(await nexus.mailed(username));
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialog).toBeHidden();
}

async function reachLastStep(page: Page) {
  await page.goto(`${wizard}?type=server`);
  await page.getByRole('radio', { name: 'tienda-api' }).check({ force: true });
  for (let step = 0; step < 3; step++) {
    await page.getByRole('button', { name: 'Siguiente' }).click();
  }
}

test('confirms who you are before saving a secret', async ({ nexus, page }) => {
  const username = await enter(nexus);
  const api = await SetupApi.start(page, { 'PUT /setup/secrets': unconfirmed() });
  await reachLastStep(page);
  await page.getByRole('button', { name: 'Añadir NEXUS_ENV_PRO' }).click();
  await page.getByLabel('Valor', { exact: true }).fill('CLAVE=1');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(asking(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await cancel(page);
  await expect(page.getByLabel('Valor', { exact: true })).toHaveValue('CLAVE=1');

  api.answer('PUT /setup/secrets', unconfirmed());
  await page.getByRole('button', { name: 'Guardar' }).click();
  await confirm(nexus, username);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Crear PR' })).toBeEnabled();
});

test('confirms who you are before opening the pull request', async ({ nexus, page }) => {
  const username = await enter(nexus);
  const branch = { branch: 'nexus/setup', files: 2 };
  const api = await SetupApi.start(page, {
    'POST /setup/preview': saved,
    'POST /setup/branch': unconfirmed(branch),
  });
  await reachLastStep(page);
  const create = page.getByRole('button', { name: 'Crear PR' });
  await create.click();
  await expect(asking(page)).toBeVisible();
  await cancel(page);
  await expect(create).toBeEnabled();
  expect(api.sent('POST /setup/pull-request')).toEqual([]);

  api.answer('POST /setup/branch', unconfirmed(branch));
  await create.click();
  await confirm(nexus, username);
  await expect(page.getByRole('heading', { name: 'Componente añadido' })).toBeVisible();
});

test('confirms who you are before adding a component', async ({ nexus, page }) => {
  const username = await enter(nexus);
  const added = 'POST /projects/p1/components';
  const api = await SetupApi.start(page, {
    'POST /setup/inspection': withWorkflows,
    [added]: unconfirmed({ id: 'c1' }),
  });
  await reachLastStep(page);
  const add = page.getByRole('button', { name: 'Añadir', exact: true });
  await add.click();
  await expect(asking(page)).toBeVisible();
  await cancel(page);
  await expect(add).toBeEnabled();
  await expect(page).toHaveURL(/components\/new/);

  api.answer(added, unconfirmed({ id: 'c1' }));
  await add.click();
  await confirm(nexus, username);
  await expect(page.getByRole('heading', { name: 'Componente añadido' })).toBeVisible();
});

test('confirms who you are before adding a service', async ({ nexus, page }) => {
  const username = await enter(nexus);
  const added = 'POST /projects/p1/components';
  const api = await SetupApi.start(page, { [added]: unconfirmed({ id: 'c1' }) });
  await page.goto(`${wizard}?type=render`);
  await page.getByRole('radio', { name: /tienda-tareas/ }).check({ force: true });
  const add = page.getByRole('button', { name: 'Añadir', exact: true });
  await add.click();
  await expect(asking(page)).toBeVisible();
  await cancel(page);
  await expect(add).toBeEnabled();

  api.answer(added, unconfirmed({ id: 'c1' }));
  await add.click();
  await confirm(nexus, username);
  await expect(page.getByRole('heading', { name: 'Componente añadido' })).toBeVisible();
});

test('confirms who you are before adding libraries', async ({ nexus, page }) => {
  const username = await enter(nexus);
  const added = 'POST /projects/p1/components';
  const api = await SetupApi.start(page, {
    'GET /connections': [{ provider: 'npm', account: 'acme' }],
    'GET /connections/npm/packages': [
      { account: 'acme', packages: ['@acme/precios', '@acme/textos'] },
    ],
    [added]: unconfirmed({ id: 'c1' }),
  });
  await page.goto('/projects/p1/libraries/new');
  await page.getByRole('checkbox', { name: 'Seleccionar todas' }).check();
  const add = page.getByRole('button', { name: 'Añadir 2' });
  await add.click();
  await expect(asking(page)).toBeVisible();
  await cancel(page);
  await expect(add).toBeEnabled();
  expect(api.sent(added)).toHaveLength(1);

  api.answer(added, unconfirmed({ id: 'c1' }));
  await add.click();
  await confirm(nexus, username);
  await expect(page.getByText('2 librerías', { exact: true })).toBeVisible();
});

test('confirms who you are before connecting an account', async ({ nexus, page }) => {
  const username = await enter(nexus);
  const connection = 'PUT /connections/render';
  const connections = [{ provider: 'render', integrationConfigured: true }];
  const api = await SetupApi.start(page, {
    'GET /connections': connections,
    [connection]: unconfirmed({ connected: true }),
  });
  await page.goto('/connections/render/connect');
  await page.getByLabel('Clave de Render', { exact: true }).fill('rnd_demo');
  const connect = page.getByRole('button', { name: 'Conectar', exact: true });
  await connect.click();
  await expect(asking(page)).toBeVisible();
  await cancel(page);
  await expect(page.getByLabel('Clave de Render', { exact: true })).toHaveValue('rnd_demo');

  api.answer(connection, unconfirmed({ connected: true }));
  await connect.click();
  await confirm(nexus, username);
  await expect(page.getByText('Render conectado')).toBeVisible();
});

test('confirms who you are when a provider sends you back', async ({ nexus, page }) => {
  const username = await enter(nexus);
  const connection = 'POST /connections/github';
  const api = await SetupApi.start(page, {
    'GET /connections': [{ provider: 'github', integrationConfigured: true }],
    [connection]: unconfirmed({ connected: true }),
  });
  await page.goto('/connect/github?code=demo&state=demo');
  await expect(asking(page)).toBeVisible();
  await cancel(page);
  await expect(page.getByText('Conexión cancelada en GitHub')).toBeVisible();

  api.answer(connection, unconfirmed({ connected: true }));
  await page.goto('/connect/github?code=demo&state=demo');
  await confirm(nexus, username);
  await expect(page.getByText('GitHub conectado')).toBeVisible();
});

test('mails a code when the account has lost its second factor', async ({ nexus, page }) => {
  const { username } = await nexus.account({ username: 'ana', password: PASSWORD });
  await page.goto('/login');
  await page.getByLabel('Usuario o correo').fill(username);
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Segundo factor' })).toBeVisible();
  await expect(page.getByText(`${username}@example.com`)).toBeVisible();
  await expect(page.getByRole('button', { name: /Reenviar en/ })).toBeDisabled();
  await nexus.expectAccessible();
  await page.getByLabel('Código').fill(await nexus.mailed(username));
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/setup/);
});
