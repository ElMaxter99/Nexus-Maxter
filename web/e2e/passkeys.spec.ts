import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

async function connectDevice(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return {
    refuse: () =>
      client.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false }),
    accept: () =>
      client.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true }),
    forget: () => client.send('WebAuthn.clearCredentials', { authenticatorId }),
  };
}

async function enter(nexus: Nexus, secondFactor: 'app' | 'email' = 'app') {
  const account = await nexus.account({ username: 'ana', password: PASSWORD, secondFactor });
  await nexus.signIn(account);
  return account.username;
}

const add = (page: Page) => page.getByRole('button', { name: 'Añadir passkey' });
const asking = (page: Page) => page.getByRole('dialog', { name: 'Confirma que eres tú' });

async function create(page: Page, name: string) {
  await page.goto('/account/passkeys');
  await add(page).click();
  const created = page.getByRole('dialog', { name: 'Passkey creada' });
  await created.getByLabel('Nombre').fill(name);
  await created.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${name} añadida`)).toBeVisible();
}

test('creates, renames and removes a passkey', async ({ nexus, page }) => {
  await enter(nexus);
  await connectDevice(page);
  await page.goto('/settings/security');
  await page.getByRole('link', { name: /Passkeys\s+Ninguna/ }).click();
  await expect(page.getByRole('heading', { name: 'Sin passkeys' })).toBeVisible();
  await nexus.expectAccessible();

  await add(page).click();
  const created = page.getByRole('dialog', { name: 'Passkey creada' });
  await expect(created.getByLabel('Nombre')).toBeFocused();
  await nexus.expectAccessible();
  await created.getByLabel('Nombre').fill('Móvil');
  await created.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Móvil añadida')).toBeVisible();
  await expect(page.getByText('Creada hoy')).toBeVisible();
  await nexus.expectAccessible();

  await add(page).click();
  await expect(page.getByText('Este dispositivo ya tiene una passkey')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('button', { name: 'Cambiar nombre de Móvil' }).click();
  const renaming = page.getByRole('dialog', { name: 'Cambiar nombre' });
  await renaming.getByLabel('Nombre').fill('iPhone de Ana');
  await renaming.getByRole('button', { name: 'Guardar' }).click();
  await page.reload();
  await expect(page.getByText('iPhone de Ana')).toBeVisible();

  await page.getByRole('button', { name: 'Borrar iPhone de Ana' }).click();
  const removing = page.getByRole('dialog', { name: 'Borrar iPhone de Ana' });
  await nexus.expectAccessible();
  await removing.getByRole('button', { name: 'Borrar passkey' }).click();
  await expect(page.getByText('iPhone de Ana borrada')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sin passkeys' })).toBeVisible();
});

test('lets you try again when the device refuses', async ({ nexus, page }) => {
  await enter(nexus);
  const device = await connectDevice(page);
  await create(page, 'Portátil');
  await device.forget();
  await device.refuse();
  await add(page).click();
  await expect(page.getByText('No se ha creado la passkey')).toBeVisible({ timeout: 20_000 });
  await nexus.expectAccessible();
  await device.accept();
  await page.getByRole('button', { name: 'Volver a intentarlo' }).click();
  await expect(page.getByRole('dialog', { name: 'Passkey creada' })).toBeVisible();
});

test('enters with a passkey and no other code', async ({ nexus, page }) => {
  const username = await enter(nexus);
  await connectDevice(page);
  await create(page, 'Móvil');
  await page.goto('/settings/security');
  await expect(page.getByText('1 guardada')).toBeVisible();
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Salir' }).click();

  const enterWithPasskey = page.getByRole('button', { name: 'Entrar con passkey' });
  await expect(enterWithPasskey).toBeVisible();
  await nexus.expectAccessible();
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route('**/api/auth/passkey/options', async (route) => {
    await held;
    await route.continue();
  });
  await enterWithPasskey.click();
  await expect(page.getByRole('button', { name: 'Esperando a la passkey' })).toBeDisabled();
  await expect(page.getByLabel('Usuario o correo')).toBeDisabled();
  await nexus.expectAccessible();
  answer();
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto('/settings/account');
  await expect(page.getByText(`${username}@example.com`)).toBeVisible();
});

test('explains why a passkey does not let you in', async ({ nexus, page }) => {
  await enter(nexus);
  const device = await connectDevice(page);
  await create(page, 'Móvil');
  await page.getByRole('button', { name: 'Borrar Móvil' }).click();
  await page.getByRole('button', { name: 'Borrar passkey' }).click();
  await expect(page.getByText('Móvil borrada')).toBeVisible();
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Salir' }).click();

  await page.getByRole('button', { name: 'Entrar con passkey' }).click();
  await expect(page.getByText('Esta passkey ya no sirve para entrar')).toBeVisible();
  await nexus.expectAccessible();

  await device.refuse();
  await page.getByRole('button', { name: 'Entrar con passkey' }).click();
  await expect(page.getByText('No se ha usado la passkey')).toBeVisible({ timeout: 20_000 });
  await nexus.expectAccessible();
});

for (const secondFactor of ['app', 'email'] as const) {
  test(`confirms who you are with a passkey or a code by ${secondFactor}`, async ({
    nexus,
    page,
  }) => {
    const username = await enter(nexus, secondFactor);
    await connectDevice(page);
    await create(page, 'Móvil');
    const needConfirmation = () =>
      page.route(
        '**/api/account/passkeys/*',
        (route) => route.fulfill({ status: 403, json: { code: 'confirmationRequired' } }),
        { times: 1 },
      );
    const remove = async () => {
      await page.getByRole('button', { name: 'Borrar Móvil' }).click();
      await page.getByRole('button', { name: 'Borrar passkey' }).click();
    };

    await needConfirmation();
    await remove();
    await expect(asking(page).getByRole('button', { name: 'Usar passkey' })).toBeFocused();
    await nexus.expectAccessible();
    const previous = await (await page.request.get(`/test/mail/${username}@example.com`)).text();
    await asking(page).getByRole('button', { name: 'Usar un código' }).click();
    if (secondFactor === 'app') {
      await asking(page).getByRole('button', { name: 'Recibir código por correo' }).click();
    }
    await expect(asking(page).getByRole('button', { name: /Reenviar en/ })).toBeVisible();
    await asking(page)
      .getByLabel('Código')
      .fill((await nexus.mailed(username, previous)).slice(0, 5));
    await asking(page).getByRole('button', { name: 'Cancelar' }).click();
    await expect(asking(page)).toBeHidden();
    await expect(page.getByText('Móvil', { exact: true })).toBeVisible();

    await needConfirmation();
    await remove();
    await asking(page).getByRole('button', { name: 'Usar passkey' }).click();
    await expect(page.getByText('Móvil borrada')).toBeVisible();
  });
}

test('closes a session with a passkey or the password', async ({ nexus, page }) => {
  await enter(nexus);
  const device = await connectDevice(page);
  await create(page, 'Móvil');
  const session = (id: string, name: string, current = false) => ({
    id,
    device: name,
    place: 'Málaga',
    lastSeenAt: new Date(),
    current,
  });
  await page.route('**/api/account/sessions', (route) =>
    route.fulfill({
      json: [
        session('5f0c7a52-3d59-4d3b-8f5e-0c4b8a3f9d10', 'Android, Chrome', true),
        session('8b1f2c63-4e6a-4c1d-9a7f-1d5c9b4e0a21', 'iPad, Safari'),
        session('9c2a3d74-5f7b-4d2e-8b80-2e6dac5f1b32', 'Windows, Edge'),
      ],
    }),
  );
  await page.goto('/settings/account');
  const closeRest = page.getByRole('button', { name: 'Cerrar las demás' });
  await closeRest.click();
  const closing = page.getByRole('dialog', { name: '¿Cerrar las otras 2 sesiones?' });
  await expect(closing.getByRole('button', { name: 'Usar passkey' })).toBeFocused();
  await nexus.expectAccessible();

  await device.refuse();
  await closing.getByRole('button', { name: 'Usar passkey' }).click();
  await expect(closing.getByText('No se ha usado la passkey')).toBeVisible({ timeout: 20_000 });
  await nexus.expectAccessible();
  await closing.getByRole('button', { name: 'Usar contraseña' }).click();
  await expect(closing.getByLabel('Contraseña', { exact: true })).toBeFocused();
  await nexus.expectAccessible();
  await closing.getByRole('button', { name: 'Usar passkey' }).click();
  await expect(closing.getByRole('button', { name: 'Usar passkey' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(closing).toHaveCount(0);
  await expect(closeRest).toBeFocused();

  await device.accept();
  await page.getByRole('button', { name: 'Cerrar iPad, Safari' }).click();
  await page
    .getByRole('dialog', { name: '¿Cerrar la sesión de iPad?' })
    .getByRole('button', { name: 'Usar passkey' })
    .click();
  await expect(page.getByText('Sesión de iPad cerrada')).toBeVisible();
  await expect(page.getByText('iPad, Safari')).toHaveCount(0);
});

test('offers to retry when the passkeys do not load', async ({ nexus, page }) => {
  await enter(nexus);
  await page.route('**/api/account/passkeys', (route) => route.fulfill({ status: 500 }), {
    times: 1,
  });
  await page.goto('/account/passkeys');
  await expect(page.getByRole('heading', { name: 'No se han podido cargar' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('heading', { name: 'Sin passkeys' })).toBeVisible();
});
