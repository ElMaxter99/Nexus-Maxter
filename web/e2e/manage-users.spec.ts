import type { Browser, Locator, Page } from '@playwright/test';
import { expect, Nexus, PASSWORD, test } from './fixtures';

const NEW_PASSWORD = 'otra frase larga y mía';
const label = (username: string) => username.charAt(0).toUpperCase() + username.slice(1);

test.beforeEach(async ({ nexus }) => {
  await nexus.signIn(
    await nexus.account({
      username: 'admin',
      role: 'superadmin',
      password: PASSWORD,
      secondFactor: 'app',
    }),
  );
});

async function addUser(nexus: Nexus, username: string) {
  return nexus.account({ username, password: PASSWORD, secondFactor: 'app' });
}

async function elsewhere(browser: Browser) {
  return (await browser.newContext({ locale: 'es-ES' })).newPage();
}

async function enter(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Usuario o correo').fill(username);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

async function openUser(page: Page, username: string) {
  await page.goto('/users');
  await page.getByLabel('Buscar usuarios').fill(username);
  await page.getByRole('link', { name: new RegExp(username, 'i') }).click();
  await expect(page.getByRole('heading', { name: label(username) })).toBeVisible();
}

async function select(page: Page, usernames: string[]) {
  const start = page.getByRole('button', { name: 'Seleccionar', exact: true });
  await expect(page.getByRole('link', { name: new RegExp(usernames[0] ?? '', 'i') })).toBeVisible();
  if (await start.isVisible()) await start.click();
  for (const username of usernames) {
    await page.getByRole('checkbox', { name: `Seleccionar a ${label(username)}` }).check();
  }
}

const actionsOf = (page: Page): Locator => page.getByRole('group', { name: 'Acciones' });

test('searches and filters the users', async ({ nexus, page }) => {
  const { username } = await addUser(nexus, 'marta');
  await page.reload();
  await page.getByLabel('Buscar usuarios').fill(username.toUpperCase());
  await expect(page.getByRole('link', { name: new RegExp(username, 'i') })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Activos 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Suspendidos 0' })).toBeDisabled();
  await nexus.expectAccessible();

  await page.getByLabel('Buscar usuarios').fill('nadie se llama así');
  await expect(page.getByRole('heading', { name: 'Nadie con «nadie se llama así»' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Borrar búsqueda' }).click();
  await expect(page.getByLabel('Buscar usuarios')).toBeFocused();
  await expect(page.getByLabel('Buscar usuarios')).toHaveValue('');
});

test('suspends several users and retries the one that fails', async ({ nexus, page }) => {
  const users = [await addUser(nexus, 'marta'), await addUser(nexus, 'pablo')] as const;
  await page.reload();
  await page.getByLabel('Buscar usuarios').fill(nexus.name(''));
  await select(
    page,
    users.map(({ username }) => username),
  );
  await nexus.expectAccessible();
  await actionsOf(page).getByRole('button', { name: 'Suspender' }).click();
  await expect(page.getByRole('dialog')).toContainText('¿Suspender a 2 usuarios?');
  await nexus.expectAccessible();

  await page.route(`**/api/admin/users/${users[1].id}/disable`, (route) => route.abort(), {
    times: 1,
  });
  await page.getByRole('dialog').getByRole('button', { name: 'Suspender' }).click();
  await expect(page.getByText('Terminado')).toBeVisible();
  await expect(page.getByText('2 de 2')).toBeVisible();
  await expect(page.getByText('No se ha podido')).toHaveCount(1);
  await nexus.expectAccessible();
  await page.getByRole('dialog').getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('2 cuentas suspendidas')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(actionsOf(page)).toHaveCount(0);
});

test('tells a suspended user why they cannot get in', async ({ nexus, page, browser }) => {
  const { username } = await addUser(nexus, 'marta');
  await openUser(page, username);
  await page.getByRole('button', { name: 'Suspender' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Suspender' }).click();
  await expect(page.getByRole('button', { name: 'Reactivar' })).toBeVisible();

  const other = await elsewhere(browser);
  await enter(other, username, 'no es esta');
  await expect(other.getByText(/Usuario o contraseña incorrectos/)).toBeVisible();
  await enter(other, username, PASSWORD);
  await expect(other.getByText('Tu cuenta está suspendida')).toBeVisible();
  await new Nexus(other, '').expectAccessible();
  await other.context().close();
});

test('generates a password that has to be changed to get in', async ({ nexus, page, browser }) => {
  const account = await addUser(nexus, 'marta');
  const other = await elsewhere(browser);
  await new Nexus(other, '').signIn(account);
  await openUser(page, account.username);
  await expect(page.getByRole('button', { name: /^Cerrar .+ · / })).toHaveCount(1);
  await nexus.expectAccessible();

  await page.getByRole('button', { name: 'Generar' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Cambiar al próximo acceso')).toBeChecked();
  await expect(dialog.getByLabel('Cerrar su sesión')).toBeChecked();
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Generar' }).click();
  const password = await dialog.getByText(/^[a-z]+-[a-z]+-[a-z]+-\d{4}$/).innerText();
  await expect(dialog.getByText(/Caduca mañana, /)).toBeVisible();
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Hecho' }).click();
  await expect(page.getByText('Temporal, caduca mañana')).toBeVisible();
  await expect(page.getByText('Ninguna abierta')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Cambiar al próximo acceso' })).toBeChecked();

  await enter(other, account.username, password);
  await other.getByRole('button', { name: 'Usar código de recuperación' }).click();
  await expect(other.getByRole('heading', { name: 'Código de recuperación' })).toBeVisible();
  await other.getByLabel('Código').fill(account.recoveryCodes[0] ?? '');
  await other.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(other.getByText('Cámbiala para entrar')).toBeVisible();
  await new Nexus(other, '').expectAccessible();
  await other.getByLabel('Contraseña nueva', { exact: true }).fill(NEW_PASSWORD);
  await other.getByLabel('Repetir contraseña', { exact: true }).fill(NEW_PASSWORD);
  await other.getByRole('button', { name: 'Guardar y entrar' }).click();
  await expect(other.getByRole('navigation', { name: 'Principal' })).toBeAttached();
  await other.context().close();
});

test('mails a code to change the password', async ({ nexus, page, browser }) => {
  const { username, id } = await addUser(nexus, 'marta');
  await openUser(page, username);
  await page.getByRole('button', { name: 'Enviar correo' }).click();
  await page.route(`**/api/admin/users/${id}/password/mail`, (route) => route.abort(), {
    times: 1,
  });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Enviar' }).click();
  await expect(dialog.getByText('No se ha podido enviar')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Generar contraseña' })).toBeVisible();
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText(`Correo enviado a ${label(username)}`)).toBeVisible();

  const other = await elsewhere(browser);
  await other.goto(`/recover/code?user=${username}`);
  await other.getByLabel('Código').fill(await nexus.mailed(username));
  await other.getByRole('button', { name: 'Continuar' }).click();
  await expect(other.getByRole('heading', { name: 'Contraseña nueva' })).toBeVisible();
  await other.context().close();
});

test('closes the sessions and asks for a new password', async ({ nexus, page, browser }) => {
  const account = await addUser(nexus, 'marta');
  const other = await elsewhere(browser);
  await new Nexus(other, '').signIn(account);
  await openUser(page, account.username);

  const change = page.getByRole('switch', { name: 'Cambiar al próximo acceso' });
  await page.route('**/password/change-required', (route) => route.abort(), { times: 1 });
  await change.click();
  await expect(page.getByText('Sin conexión con Nexus')).toBeVisible();
  await expect(change).not.toBeChecked();
  const saved = page.waitForResponse('**/password/change-required');
  await change.click();
  expect((await saved).ok()).toBe(true);
  await expect(change).toBeChecked();

  await page.getByRole('button', { name: 'Cerrar todas' }).click();
  await expect(page.getByRole('dialog')).toContainText('¿Cerrar la sesión de Marta');
  await page.getByRole('dialog').getByRole('button', { name: 'Cerrar sesiones' }).click();
  await expect(page.getByText('1 sesión cerrada')).toBeVisible();
  await expect(page.getByText('Ninguna abierta')).toBeVisible();
  await other.reload();
  await expect(other).toHaveURL(/\/login$/);
  await other.context().close();

  await page.goto('/users');
  await page.getByLabel('Buscar usuarios').fill(account.username);
  await expect(
    page.getByText(/Cambio (de contraseña )?pendiente/).filter({ visible: true }),
  ).toBeVisible();
});
