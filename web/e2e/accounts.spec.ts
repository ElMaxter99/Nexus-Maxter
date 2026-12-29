import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

type Person = { username: string; secret: string; recoveryCodes: string[]; name: string };

const nameOf = (username: string) => username.charAt(0).toUpperCase() + username.slice(1);

async function people(nexus: Nexus): Promise<{ user: Person; admin: Person }> {
  const create = async (username: string, role: 'user' | 'superadmin') => {
    const account = await nexus.account({
      username,
      role,
      password: PASSWORD,
      secondFactor: 'app',
    });
    return { ...account, name: nameOf(account.username) };
  };
  return { user: await create('maxter', 'user'), admin: await create('admin', 'superadmin') };
}

const chooser = (page: Page) => page.getByRole('button', { name: /^Cambiar de cuenta/ });
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Cambiar de cuenta' });
const toast = (page: Page, text: string) => page.getByText(text, { exact: true });

/** The authenticator code of a moment is only valid once, so entering again takes a recovery one. */
async function prove(nexus: Nexus, { secret, recoveryCodes }: Person, again = false) {
  const { page } = nexus;
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Segundo factor' })).toBeVisible();
  if (again) {
    await page.getByRole('button', { name: 'Usar código de recuperación' }).click();
    await expect(page.getByRole('heading', { name: 'Código de recuperación' })).toBeVisible();
  }
  const code = again ? (recoveryCodes[0] ?? '') : await nexus.authenticator(secret);
  await page.getByLabel('Código').fill(code);
  if (again) await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

async function add(nexus: Nexus, person: Person, again = false) {
  const { page } = nexus;
  await chooser(page).click();
  await sheet(page).getByRole('button', { name: 'Añadir cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Añadir cuenta' })).toBeVisible();
  await page.getByLabel('Usuario o correo').fill(person.username);
  await prove(nexus, person, again);
  await expect(toast(page, `${person.name} añadida`)).toBeVisible();
}

async function openBoth(nexus: Nexus) {
  const both = await people(nexus);
  await nexus.signIn(both.user);
  await add(nexus, both.admin);
  return both;
}

async function change(page: Page, { name }: Person) {
  await chooser(page).click();
  await sheet(page).getByRole('button', { name }).click();
  await expect(toast(page, `Estás en ${name}`)).toBeVisible();
}

test('adds an account and returns to where each one was', async ({ nexus, page }) => {
  const { user, admin } = await people(nexus);
  await nexus.signIn(user);
  await page.goto('/libraries');
  await chooser(page).click();
  await expect(sheet(page).getByText(user.name)).toBeVisible();
  await nexus.expectAccessible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);

  await chooser(page).click();
  await sheet(page).getByRole('button', { name: 'Añadir cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Añadir cuenta' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page).toHaveURL(/\/libraries$/);

  await add(nexus, admin);
  await expect(page).toHaveURL(/\/users$/);
  await page.goto('/audit');
  await change(page, user);
  await expect(page).toHaveURL(/\/libraries$/);
  await change(page, admin);
  await expect(page).toHaveURL(/\/audit$/);
  await chooser(page).click();
  await expect(sheet(page).getByRole('button', { name: user.name })).toBeVisible();
  await nexus.expectAccessible();
});

test('leaves the account that was being added halfway', async ({ nexus, page }) => {
  const { user, admin } = await people(nexus);
  await nexus.signIn(user);
  await chooser(page).click();
  await sheet(page).getByRole('button', { name: 'Añadir cuenta' }).click();
  await page.getByLabel('Usuario o correo').fill(admin.username);
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Segundo factor' })).toBeVisible();
  await page.getByRole('link', { name: 'Volver' }).click();
  await expect(page.getByRole('heading', { name: 'Añadir cuenta' })).toBeVisible();
  await page.getByRole('link', { name: 'Entrar con un código' }).click();
  await expect(page).toHaveURL(/\/login\/code$/);
  await page.getByRole('link', { name: 'Volver' }).click();
  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page).toHaveURL(/\/projects$/);
});

test('tells when changing fails or there is no connection', async ({ nexus, page }) => {
  const { user } = await openBoth(nexus);
  await page.route('**/auth/accounts/switch', (route) => route.fulfill({ status: 500, body: '' }));
  await chooser(page).click();
  const row = sheet(page).getByRole('button', { name: user.name });
  await row.click();
  await expect(sheet(page).getByText('No se ha podido cambiar')).toBeVisible();
  await expect(row).toBeEnabled();
  await nexus.expectAccessible();
  await page.keyboard.press('Escape');

  await page.route('**/auth/**', (route) => route.abort());
  await page.route('**/health', (route) => route.abort());
  await chooser(page).click();
  await expect(sheet(page).getByText('Sin conexión')).toBeVisible();
  await expect(row).toBeDisabled();
  await expect(sheet(page).getByRole('button', { name: 'Añadir cuenta' })).toBeDisabled();
});

test('signs in again with an account whose session ended', async ({ nexus, page }) => {
  const { user, admin } = await openBoth(nexus);
  await page.context().clearCookies({ name: /nexus-others/ });
  await chooser(page).click();
  const row = sheet(page).getByRole('button', { name: user.name });
  await expect(row).toContainText('Sesión caducada');
  await nexus.expectAccessible();
  await row.click();
  await expect(page.getByRole('heading', { name: 'Volver a entrar' })).toBeVisible();
  await expect(page.getByText(`${user.username}@example.com`)).toBeVisible();
  await nexus.expectAccessible();
  await prove(nexus, user, true);
  await expect(toast(page, `Estás en ${user.name}`)).toBeVisible();
  await change(page, admin);
});

test('opens a link of the other account', async ({ nexus, page }) => {
  const { user, admin } = await openBoth(nexus);
  await page.goto('/schedules');
  await expect(page.getByRole('heading', { name: `Esta página es de ${user.name}` })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: `Seguir en ${admin.name}` }).click();
  await expect(page).toHaveURL(/\/users$/);
  await page.goto('/schedules');
  await page.getByRole('button', { name: `Abrir con ${user.name}` }).click();
  await expect(page).toHaveURL(/\/schedules$/);
  await expect(toast(page, `Estás en ${user.name}`)).toBeVisible();

  await page.goto('/superadmin/settings/alerts');
  await page.getByRole('button', { name: `Abrir con ${admin.name}` }).click();
  await expect(page).toHaveURL(/\/settings\/alerts$/);
  await expect(page.getByText('Entradas bloqueadas', { exact: true })).toBeVisible();
});

test('changes from the list in the account page', async ({ nexus, page }) => {
  const { user, admin } = await openBoth(nexus);
  await page.goto('/settings/account');
  const row = (name: string) => page.getByRole('main').getByRole('button', { name });
  await expect(row(user.name)).toContainText('Cambiar');
  await nexus.expectAccessible();
  await row(user.name).click();
  await expect(toast(page, `Estás en ${user.name}`)).toBeVisible();

  await page.goto('/settings/account');
  await page.route('**/auth/accounts/switch', (route) => route.fulfill({ status: 500, body: '' }));
  await row(admin.name).click();
  await expect(page.getByText('No se ha podido cambiar')).toBeVisible();
  await nexus.expectAccessible();
  await page.unroute('**/auth/accounts/switch');
  await row(admin.name).click();
  await expect(toast(page, `Estás en ${admin.name}`)).toBeVisible();
});

test('removes an account from the device', async ({ nexus, page }) => {
  const { user } = await openBoth(nexus);
  await page.goto('/settings/account');
  await expect(page.getByRole('heading', { name: 'Cambiar de cuenta' })).toBeVisible();
  const remove = page.getByRole('button', { name: `Quitar ${user.name}` });
  await expect(remove).toHaveCount(0);
  await page.getByRole('button', { name: 'Editar las cuentas' }).click();
  await expect(page.getByRole('heading', { name: 'Quitar cuentas' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: /^Listo/ }).click();
  await expect(remove).toHaveCount(0);
  await page.getByRole('button', { name: 'Editar las cuentas' }).click();
  await remove.click();
  await nexus.expectAccessible();
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar', exact: true }).click();
  await expect(toast(page, `${user.name} quitada`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Cuentas en este dispositivo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Editar las cuentas' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('leaves one account or all of them', async ({ nexus, page }) => {
  const { user, admin } = await openBoth(nexus);
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Salir' }).click();
  const dialog = page.getByRole('dialog', { name: `¿Salir de ${admin.name}?` });
  await expect(dialog).toBeVisible();
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Salir', exact: true }).click();
  await expect(toast(page, `Estás en ${user.name}`)).toBeVisible();

  await add(nexus, admin, true);
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Salir' }).click();
  await page.getByRole('button', { name: 'Salir de las dos cuentas' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/login$/);
});

test('every tab follows the account in use', async ({ nexus, page, context }) => {
  const { user } = await openBoth(nexus);
  const other = await context.newPage();
  await other.goto('/users');
  await expect(other.getByRole('heading', { name: 'Usuarios', level: 1 })).toBeVisible();
  await change(page, user);
  await expect(other).toHaveURL(/\/projects$/);
});
