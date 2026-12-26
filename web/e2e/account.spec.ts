import type { Browser, Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

test('chooses the alerts that arrive by email', async ({ nexus, page }) => {
  await nexus.signIn(
    await nexus.account({ username: 'marta', password: PASSWORD, secondFactor: 'app' }),
  );
  await page.goto('/settings');
  const success = page.getByRole('switch', { name: 'Despliegue correcto' });
  await expect(success).not.toBeChecked();
  await nexus.expectAccessible();
  const saved = page.waitForResponse('**/api/alerts');
  await success.click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(success).toBeChecked();
  await page.getByRole('button', { name: 'Enviar prueba' }).click();
  await expect(page.getByText('Correo de prueba enviado')).toBeVisible();
});

test('changes the password and leaves', async ({ nexus, page }) => {
  const account = await nexus.account({
    username: 'maxter',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await nexus.signIn(account);
  await page.goto('/account');
  await expect(page.getByText('Cambiada hoy')).toBeVisible();
  await expect(page.getByText('Málaga · ahora')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('link', { name: /Contraseña/ }).click();
  await page.getByLabel('Contraseña actual', { exact: true }).fill('no es esta');
  await page.getByLabel('Contraseña nueva', { exact: true }).fill('otra frase larga');
  await page.getByLabel('Repetir contraseña', { exact: true }).fill('otra frase larga');
  await expect(page.getByRole('button', { name: 'Guardar' })).toBeEnabled();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Contraseña incorrecta')).toBeVisible();

  await page.getByLabel('Contraseña actual', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Contraseña cambiada')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tu cuenta' })).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login$/);
});

async function openElsewhere(browser: Browser, nexus: Nexus, username: string) {
  const page = await (await browser.newContext()).newPage();
  const previous = await nexus.mailed(username);
  await page.goto('/login');
  await page.getByLabel('Usuario o correo').fill(username);
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByLabel('Código').fill(await nexus.mailed(username, previous));
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Principal' })).toBeAttached();
  return page;
}

test('closes one session and then the rest with the password', async ({ nexus, page, browser }) => {
  test.slow();
  const account = await nexus.account({
    username: 'maxter',
    password: PASSWORD,
    secondFactor: 'email',
  });
  await nexus.signIn(account);
  const others: Page[] = [];
  for (let opened = 0; opened < 3; opened++) {
    others.push(await openElsewhere(browser, nexus, account.username));
  }
  await page.goto('/account');
  const closeOne = page.getByRole('button', { name: /^Cerrar .+, / });
  const closeRest = page.getByRole('button', { name: 'Cerrar las demás' });
  await expect(closeOne).toHaveCount(3);
  await nexus.expectAccessible();

  await closeOne.first().click();
  const one = page.getByRole('dialog', { name: /¿Cerrar la sesión de .+\?/ });
  await expect(one.getByLabel('Contraseña', { exact: true })).toBeFocused();
  await one.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await one.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page.getByText(/^Sesión de .+ cerrada$/)).toBeVisible();
  await expect(closeOne).toHaveCount(2);

  await closeRest.click();
  const rest = page.getByRole('dialog', { name: '¿Cerrar las otras 2 sesiones?' });
  await expect(rest.getByRole('button', { name: 'Usar passkey' })).toHaveCount(0);
  await rest.getByLabel('Contraseña', { exact: true }).fill('no es esta');
  await rest.getByRole('button', { name: 'Cerrar sesiones' }).click();
  await expect(rest.getByText('Contraseña incorrecta. Quedan 4 intentos')).toBeVisible();
  await nexus.expectAccessible();
  await rest.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await page.route('**/api/account/sessions/close', (route) => route.abort(), { times: 1 });
  await rest.getByRole('button', { name: 'Cerrar sesiones' }).click();
  await expect(rest.getByText('Sin conexión con Nexus')).toBeVisible();
  await rest.getByRole('button', { name: 'Cerrar sesiones' }).click();
  await expect(page.getByText('2 sesiones cerradas')).toBeVisible();
  await expect(closeOne).toHaveCount(0);
  await expect(closeRest).toHaveCount(0);
  await nexus.expectAccessible();

  for (const other of others) {
    await other.getByRole('link', { name: 'Ajustes' }).first().click();
    await expect(other).toHaveURL(/\/login$/);
    await expect(other.getByText('Se ha cerrado tu sesión')).toBeVisible();
    await other.context().close();
  }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sesiones' })).toBeVisible();
});

test('renews the recovery codes after confirming who you are', async ({ nexus, page }) => {
  const account = await nexus.account({
    username: 'maxter',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await nexus.signIn(account);
  await page.goto('/account');
  await page.route(
    '**/api/account/recovery-codes',
    (route) => route.fulfill({ status: 403, json: { code: 'confirmationRequired' } }),
    { times: 1 },
  );
  await page.getByRole('button', { name: /Códigos de recuperación/ }).click();
  const renewing = page.getByRole('dialog', { name: 'Crear códigos nuevos' });
  await expect(renewing).toBeVisible();
  await nexus.expectAccessible();
  await page.keyboard.press('Escape');
  await expect(renewing).toHaveCount(0);

  await page.getByRole('button', { name: /Códigos de recuperación/ }).click();
  await renewing.getByRole('button', { name: 'Crear' }).click();
  const confirming = page.getByRole('dialog', { name: 'Confirma que eres tú' });
  await expect(confirming).toBeVisible();
  await nexus.expectAccessible();
  await confirming.getByRole('button', { name: 'Recibir código por correo' }).click();
  await expect(confirming.getByRole('button', { name: /Reenviar en/ })).toBeVisible();
  await confirming.getByLabel('Código').fill(await nexus.mailed(account.username));
  await confirming.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('list', { name: 'Códigos de recuperación' })).toBeVisible();
  await expect(page.getByText(account.recoveryCodes[0] ?? '')).toHaveCount(0);
  await page.getByRole('button', { name: 'Los he guardado' }).click();
  await expect(page.getByText('Quedan 8')).toBeVisible();
});

test('offers to retry when the account does not load', async ({ nexus, page }) => {
  const account = await nexus.account({
    username: 'maxter',
    password: PASSWORD,
    secondFactor: 'email',
  });
  await nexus.signIn(account);
  await page.route('**/api/account', (route) => route.fulfill({ status: 500 }), { times: 1 });
  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'No se ha podido cargar' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('Seguridad')).toBeVisible();
});
