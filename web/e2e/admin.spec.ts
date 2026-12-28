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

test('invites, suspends and reactivates a user', async ({ nexus, page }) => {
  await expect(page.getByRole('heading', { name: 'Usuarios' })).toBeVisible();
  await expect(inUsers(nexus, 'admin')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('link', { name: 'Nuevo usuario' }).click();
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
  await expect(page.getByText('Invitado').filter({ visible: true })).toBeVisible();
  await expect(page.getByText('Nunca')).toBeVisible();
  await nexus.expectAccessible();
  await expect(page.getByText('Sin definir')).toBeVisible();
  await page.getByRole('button', { name: 'Enviar correo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByText(/Correo enviado a Lucia/)).toBeVisible();
  await nexus.mailed(nexus.name('lucia'), invitation);

  await page.getByRole('button', { name: 'Suspender' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('¿Suspender a Lucia');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Suspender' }).click();
  await expect(page.getByText('Suspendido').filter({ visible: true })).toBeVisible();
  await expect(page.getByText(/Cuenta de Lucia.* suspendida/)).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Reactivar' }).click();
  await expect(page.getByText('Invitado').filter({ visible: true })).toBeVisible();
});

test('does not let superadmins manage themselves', async ({ nexus, page }) => {
  await inUsers(nexus, 'admin').click();
  await expect(page.getByText('Último acceso')).toBeVisible();
  for (const name of ['Suspender', 'Generar', 'Cerrar todas']) {
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  }
});

test('configures the mail', async ({ nexus, page }) => {
  await page.route('**/api/admin/mail', (route) => route.fulfill({ json: null }), { times: 2 });
  await page.getByRole('link', { name: 'Integraciones', exact: true }).click();
  const mail = page.getByRole('main').getByRole('link', { name: /Correo/ });
  await expect(mail).toContainText('Pendiente');
  await nexus.expectAccessible();
  await mail.click();
  await expect(page).toHaveURL('/integrations/mail');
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

test('marks only the section on screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'With a mouse, the section under it is highlighted too');
  const nav = page.getByRole('navigation', { name: 'Principal' });
  const colorOf = (name: string) =>
    nav.getByRole('link', { name }).evaluate((link) => getComputedStyle(link).color);
  await nav.getByRole('link', { name: 'Ajustes' }).hover();
  await page.waitForTimeout(300);
  expect(await colorOf('Ajustes')).toBe(await colorOf('Auditoría'));
  expect(await colorOf('Usuarios')).not.toBe(await colorOf('Auditoría'));
});

test('remembers the theme', async ({ page }) => {
  await page.getByRole('link', { name: 'Ajustes', exact: true }).click();
  await page.getByRole('link', { name: /^App/ }).click();
  await page.getByText('Oscuro').click();
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Oscuro' })).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
