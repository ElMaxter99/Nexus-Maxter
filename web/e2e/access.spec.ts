import root from '../../package.json' with { type: 'json' };
import { expect, PASSWORD, test } from './fixtures';

test('shows the version before and after signing in', async ({ nexus, page }) => {
  const visible = page.getByText(`v${root.version}`).filter({ visible: true });
  await page.goto('/login');
  await expect(visible).toHaveCount(1);

  await nexus.signIn(
    await nexus.account({ username: 'maxter', password: PASSWORD, secondFactor: 'app' }),
  );
  await page.goto('/settings');
  await expect(visible).toHaveCount(1);
  await page.context().clearCookies();

  await nexus.signIn(
    await nexus.account({
      username: 'admin',
      role: 'superadmin',
      password: PASSWORD,
      secondFactor: 'app',
    }),
  );
  await page.goto('/nexus');
  await expect(page.getByRole('main').getByText(`v${root.version}`)).toBeVisible();
  await nexus.expectAccessible();
});

test('signs in with a password and the authenticator', async ({ nexus, page }) => {
  const account = await nexus.account({
    username: 'maxter',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await nexus.expectAccessible();

  await page.getByLabel('Usuario o correo').fill(account.username);
  await page.getByLabel('Contraseña', { exact: true }).fill('otra contraseña');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Usuario o contraseña incorrectos');

  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Segundo factor' })).toBeVisible();
  await nexus.expectAccessible();

  const right = await nexus.authenticator(account.secret);
  await page.getByLabel('Código').fill(right === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText(/Código incorrecto\. Quedan \d intentos/)).toBeVisible();

  await page.getByLabel('Código').fill(await nexus.authenticator(account.secret));
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Proyectos', level: 1 })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Proyectos', level: 1 })).toBeVisible();
  await page.goto('/users');
  await expect(page).toHaveURL(/\/projects$/);
});

test('signs in with a mailed code, and a recovery code as second factor', async ({
  nexus,
  page,
}) => {
  const account = await nexus.account({
    username: 'maxter',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await page.goto('/login');
  await page.getByRole('link', { name: 'Entrar con un código' }).click();
  await expect(page).toHaveURL(/\/login\/code$/);
  await page.getByLabel('Usuario o correo').fill(account.username);
  await page.getByRole('button', { name: 'Enviar código' }).click();
  await expect(page.getByRole('heading', { name: 'Mira tu correo' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Reenviar en 0:\d\d/ })).toBeDisabled();
  await nexus.expectAccessible();
  await page.getByLabel('Código').fill(await nexus.mailed(account.username));
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Segundo factor' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recibir código por correo' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Usar código de recuperación' }).click();
  await expect(page.getByRole('heading', { name: 'Código de recuperación' })).toBeVisible();
  await page.getByLabel('Código').fill(account.recoveryCodes[0] ?? '');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto('/account');
  await expect(page.getByText('Quedan 7')).toBeVisible();
});

test('a mailed code expires after ten minutes', async ({ nexus, page }) => {
  const account = await nexus.account({ username: 'maxter', password: PASSWORD });
  await page.clock.install();
  await page.goto('/login/code');
  await page.getByLabel('Usuario o correo').fill(account.username);
  await page.getByRole('button', { name: 'Enviar código' }).click();
  await expect(page.getByRole('heading', { name: 'Mira tu correo' })).toBeVisible();
  await page.clock.fastForward('10:01');
  await expect(page.getByRole('heading', { name: 'El código ha caducado' })).toBeVisible();
  await nexus.expectAccessible();
});

test('recovers a forgotten password', async ({ nexus, page }) => {
  const account = await nexus.account({
    username: 'maxter',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await page.goto('/login');
  await page.getByRole('link', { name: 'He olvidado la contraseña' }).click();
  await expect(page.getByRole('heading', { name: 'Recuperar contraseña' })).toBeVisible();
  await page.getByLabel('Usuario o correo').fill(`${account.username}@example.com`);
  await page.getByRole('button', { name: 'Enviar código' }).click();
  await page.getByLabel('Código').fill(await nexus.mailed(account.username));
  await page.getByRole('button', { name: 'Continuar' }).click();

  const save = page.getByRole('button', { name: 'Guardar' });
  await page.getByLabel('Contraseña nueva', { exact: true }).fill('otra frase larga');
  await page.getByLabel('Repetir contraseña', { exact: true }).fill('otra cosa');
  await expect(page.getByRole('alert').filter({ hasText: 'No coinciden' })).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByLabel('Repetir contraseña', { exact: true }).fill('otra frase larga');
  await expect(save).toBeEnabled();
  await nexus.expectAccessible();
  await save.click();
  await expect(page.getByRole('heading', { name: 'Contraseña cambiada' })).toBeVisible();
  await page.getByRole('link', { name: 'Entrar' }).click();
  await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
});

test('an invited person sets a password and the authenticator', async ({ nexus, page }) => {
  const { username } = await nexus.account({ username: 'lucia' });
  await page.goto(`/code?user=${username}`);
  await page.getByLabel('Código').fill(await nexus.mailed(username));
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Define tu contraseña' })).toBeVisible();
  await expect(page.getByText('1 de 3')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Contraseña nueva', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Repetir contraseña', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Siguiente' }).click();

  await expect(page.getByRole('heading', { name: 'Segundo factor' })).toBeVisible();
  await nexus.expectAccessible();
  await page.goto('/account');
  await expect(page).toHaveURL(/\/setup\/second-factor$/);
  await page.getByRole('link', { name: /App de autenticación/ }).click();
  const secret = (await page.locator('dd').textContent())?.replaceAll(' ', '') ?? '';
  await expect(page.getByRole('img', { name: 'Código QR' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Código', { exact: true }).fill(await nexus.authenticator(secret));
  await page.getByRole('button', { name: 'Activar' }).click();

  await expect(
    page.getByRole('list', { name: 'Códigos de recuperación' }).locator('li'),
  ).toHaveCount(8);
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Los he guardado' }).click();
  await expect(page.getByRole('heading', { name: 'Conexiones' })).toBeVisible();
  await expect(page.getByText('3 de 3')).toBeVisible();
  await nexus.expectAccessible();
  await page.route('**/api/connections', (route) =>
    route.fulfill({
      json: [
        { provider: 'github', account: 'lucia', integrationConfigured: true },
        { provider: 'npm', account: null },
      ],
    }),
  );
  await page.getByRole('link', { name: 'Conectar npm' }).click();
  await expect(page.getByLabel('Organización o usuario')).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Conectado')).toBeVisible();
  await page.getByRole('button', { name: 'Crear primer proyecto' }).click();
  await expect(page.getByRole('heading', { name: 'Nuevo proyecto' })).toBeVisible();
});

test('an invited superadmin goes straight to the authenticator', async ({ nexus, page }) => {
  const { username } = await nexus.account({ username: 'admin', role: 'superadmin' });
  await page.goto(`/code?user=${username}`);
  await page.getByLabel('Código').fill(await nexus.mailed(username));
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText('1 de 2')).toBeVisible();
  await page.getByLabel('Contraseña nueva', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Repetir contraseña', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Siguiente' }).click();

  await expect(page.getByRole('heading', { name: 'App de autenticación' })).toBeVisible();
  await expect(page.getByText('2 de 2')).toBeVisible();
  await page.goto('/setup/second-factor');
  await expect(page).toHaveURL(/\/setup\/app$/);
});

test('says when too many attempts block the account', async ({ nexus, page }) => {
  await page.route('**/api/auth/password/login', (route) =>
    route.fulfill({ status: 429, json: { code: 'tooManyAttempts', retryAfterSeconds: 872 } }),
  );
  await page.goto('/login');
  await page.getByLabel('Usuario o correo').fill('maxter');
  await page.getByLabel('Contraseña', { exact: true }).fill('una cualquiera');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText(/Demasiados intentos\. Espera 14:3\d/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeDisabled();
  await nexus.expectAccessible();
});

test('says when Nexus cannot be reached', async ({ nexus, page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/login');
  await expect(page.locator('nx-note').getByText('Sin conexión con Nexus')).toBeVisible();
  await nexus.expectAccessible();
  await page.goto('/nada');
  await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible();
  await nexus.expectAccessible();
});
