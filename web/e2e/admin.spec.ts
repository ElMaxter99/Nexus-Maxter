import { expect, type Nexus, PASSWORD, test } from './fixtures';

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

const inUsers = (nexus: Nexus, username: string) =>
  nexus.page.getByRole('link', { name: new RegExp(nexus.name(username), 'i') });

test('invites, resets, disables and enables a user', async ({ nexus, page }) => {
  await expect(page.getByRole('heading', { name: 'Usuarios' })).toBeVisible();
  await expect(inUsers(nexus, 'admin')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('link', { name: /Añadir usuario|Nuevo usuario/ }).click();
  await page.getByLabel('Usuario', { exact: true }).first().fill(nexus.name('lucia'));
  await page.getByLabel('Correo').fill(`${nexus.name('admin')}@example.com`);
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Crear e invitar' }).click();
  await expect(page.getByText('Ya hay un usuario con ese correo')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Crear e invitar' })).toBeDisabled();
  await page.getByLabel('Correo').fill(`${nexus.name('lucia')}@example.com`);
  await page.getByRole('button', { name: 'Crear e invitar' }).click();
  await expect(page.getByText(/Invitación enviada a Lucia/)).toBeVisible();
  const invitation = await nexus.mailed(nexus.name('lucia'));

  await inUsers(nexus, 'lucia').click();
  await expect(page).toHaveURL(/\/users\/[\w-]+$/);
  await expect(page.getByText('Invitado')).toBeVisible();
  await expect(page.getByText('Nunca')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Restablecer contraseña' }).click();
  await expect(page.getByText(/Invitación enviada a Lucia/)).toBeVisible();
  await nexus.mailed(nexus.name('lucia'), invitation);

  await page.getByRole('button', { name: 'Desactivar' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('¿Desactivar a Lucia');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Desactivar' }).click();
  await expect(page.getByText('Inactivo')).toBeVisible();
  await page.getByRole('button', { name: 'Activar' }).click();
  await expect(page.getByText('Invitado')).toBeVisible();
});

test('does not let superadmins disable themselves', async ({ nexus, page }) => {
  await inUsers(nexus, 'admin').click();
  await expect(page.getByText('Último acceso')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desactivar' })).toHaveCount(0);
});

test('configures the mail', async ({ nexus, page }) => {
  await page.route('**/api/admin/mail', (route) => route.fulfill({ json: null }), { times: 1 });
  await page.getByRole('link', { name: 'Correo', exact: true }).click();
  await expect(page.getByText('Sin correo no hay códigos ni avisos')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  await nexus.expectAccessible();

  await page.getByLabel('Token de Resend', { exact: true }).fill('re_unverified');
  await page.getByLabel('Remitente').fill('nexus@example.com');
  await page.getByRole('button', { name: 'Enviar prueba' }).click();
  await expect(page.getByText('Resend rechaza el remitente')).toBeVisible();
  await expect(page.getByText('Dominio sin verificar en Resend')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByLabel('Token de Resend', { exact: true }).fill('re_demo');
  await page.getByRole('button', { name: 'Enviar prueba' }).click();
  await expect(page.getByText('Correo de prueba enviado')).toBeVisible();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Correo guardado')).toBeVisible();
  await expect(page.getByLabel('Token de Resend', { exact: true })).toHaveValue('');

  await page.getByText('SMTP', { exact: true }).click();
  await expect(page.getByLabel('Puerto')).toHaveValue('587');
  await expect(page.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  await nexus.expectAccessible();
});

test('remembers the theme', async ({ page }) => {
  await page.getByRole('link', { name: 'Cuenta', exact: true }).click();
  await page.getByText('Oscuro').click();
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Oscuro' })).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
