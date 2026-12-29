import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';
import { VaultApi, values } from './vault-api';

const home = '/components/c1/configuration';
const visible = { visible: true };

async function enter(nexus: Nexus) {
  const account = { username: 'ana', password: PASSWORD, secondFactor: 'app' as const };
  await nexus.signIn(await nexus.account(account));
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

async function look(page: Page, name: string) {
  const directory = process.env['SCREENSHOTS'];
  if (!directory) return;
  await page.waitForTimeout(300);
  const device = isPhone(page) ? 'movil' : 'escritorio';
  await page.screenshot({ path: `${directory}/${name}-${device}.png`, fullPage: true });
}

async function addAuthenticator(page: Page, hasPrf = true) {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf,
    },
  });
  return { client, authenticatorId };
}

async function addPasskey(page: Page) {
  await page.goto('/account/passkeys');
  await page.getByRole('button', { name: 'Añadir passkey' }).filter(visible).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'añadida' })).toBeVisible();
}

const press = (page: Page, name: string) =>
  page.getByRole('button', { name }).filter(visible).click();

async function readShownCode(page: Page) {
  const list = page.getByRole('list', { name: 'Código de recuperación' }).getByRole('listitem');
  await expect(list).toHaveCount(6);
  const groups = await list.allTextContents();
  return groups.map((group) => group.trim());
}

async function createCode(page: Page) {
  const groups = await readShownCode(page);
  await press(page, 'Ya lo tengo guardado');
  await page.getByLabel('Grupo 2').fill((groups[1] ?? '').toLowerCase());
  await page.getByLabel('Grupo 5').fill(groups[4] ?? '');
  await press(page, 'Comprobar');
  await page.getByLabel('Gestor de contraseñas').check();
  await page.getByLabel('Papel en casa').check();
  await press(page, 'Terminar');
  return groups.join('-');
}

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== 'chromium', 'The virtual passkeys are only in Chromium');
});

test('creates the code and checks it', async ({ nexus, page }) => {
  await enter(nexus);
  await addAuthenticator(page);
  const vault = await VaultApi.start(page);
  await addPasskey(page);
  await look(page, '30-passkeys-sin-codigo');
  await page.getByRole('link', { name: /Código de recuperación/ }).click();
  await expect(page.getByRole('heading', { name: 'Sin código' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '31-sin-codigo');
  await press(page, 'Crear código');
  const groups = await readShownCode(page);
  expect(groups).toHaveLength(6);
  await nexus.expectAccessible();
  await look(page, '32-codigo');
  const downloading = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Descargar PDF' }).click();
  const pdf = await readFile(await (await downloading).path(), 'latin1');
  expect(pdf).toContain(`(${groups[3]})`);

  await press(page, 'Ya lo tengo guardado');
  await page.getByLabel('Grupo 2').fill(groups[1] ?? '');
  await page.getByLabel('Grupo 5').fill('AAAAA');
  await press(page, 'Comprobar');
  await expect(page.getByText('No coincide').filter(visible)).toHaveCount(1);
  await nexus.expectAccessible();
  await look(page, '33-no-coincide');
  await press(page, 'Ver el código');
  expect(await readShownCode(page)).toEqual(groups);
  await press(page, 'Ya lo tengo guardado');
  await page.getByLabel('Grupo 5').fill(groups[4] ?? '');
  await press(page, 'Comprobar');
  await page.getByLabel('USB guardado').check();
  await expect(page.getByText('1 de 2')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Terminar' }).filter(visible)).toBeDisabled();
  await look(page, '34-un-sitio');
  await page.getByLabel('Papel en casa').check();
  await nexus.expectAccessible();
  await press(page, 'Terminar');
  await expect(page.getByText('Código guardado')).toBeVisible();
  await expect(page.getByText('Comprobado hoy')).toBeVisible();
  await expect(page.getByText('Papel y USB')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '35-guardado');
  const sent = JSON.stringify(vault.api.sent('POST /vault'));
  expect(sent).not.toContain(groups[0]);
  expect(sent).not.toContain('AGE-SECRET-KEY');

  if (vault.recovery) vault.recovery.checkedAt = '2025-12-01T10:00:00Z';
  await page.reload();
  await expect(page.getByText(/Sin comprobar 1\d meses/)).toBeVisible();
  await look(page, '36-sin-comprobar');
  await page.getByRole('link', { name: 'Comprobar' }).click();
  await page.getByLabel('Código', { exact: true }).fill('AAAAA-AAAAA');
  await press(page, 'Comprobar');
  await expect(page.getByText('Código incorrecto')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '37-comprobar');
  await page.getByLabel('Código', { exact: true }).fill(groups.join(' ').toLowerCase());
  await press(page, 'Comprobar');
  await expect(page.getByText('Comprobado hoy')).toBeVisible();
  await page.goto('/account/passkeys');
  await expect(page.getByText('Activada')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '38-passkeys');
});

test('sees, compares and exports the secrets', async ({ nexus, page }) => {
  await enter(nexus);
  await addAuthenticator(page);
  const vault = await VaultApi.start(page);
  await addPasskey(page);
  await page.goto('/account/recovery');
  await press(page, 'Crear código');
  await createCode(page);
  await expect(page.getByText('Código guardado')).toBeVisible();
  await vault.fill();

  await page.goto(home);
  await expect(page.getByRole('button', { name: 'Ver ENCRYPTION_KEY' })).toHaveCount(0);
  await press(page, 'Ver ORS_API_KEY');
  await expect(page.getByText(values['ORS_API_KEY'] ?? '').filter(visible)).toBeVisible();
  await expect(page.getByText(/^(30|2\d) s$/).filter(visible)).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '40-visto');
  await press(page, 'Tapar ORS_API_KEY');
  await expect(page.getByText(values['ORS_API_KEY'] ?? '')).toHaveCount(0);

  await page.evaluate(() => {
    const { credentials } = navigator;
    credentials.get = async () => {
      Reflect.deleteProperty(credentials, 'get');
      throw new DOMException('', 'NotAllowedError');
    };
  });
  await press(page, 'Ver ORS_API_KEY');
  await expect(page.getByText('Passkey cancelada')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '41-cancelada');
  await press(page, 'Reintentar');
  await expect(page.getByText(values['ORS_API_KEY'] ?? '').filter(visible)).toBeVisible();

  await page.getByRole('radio', { name: 'Comparar' }).check({ force: true });
  await expect(page.getByText(values['ORS_API_KEY'] ?? '')).toHaveCount(0);
  await press(page, 'Ver secretos');
  await expect(page.getByText(values['ORS_API_KEY'] ?? '').filter(visible)).toHaveCount(2);
  await nexus.expectAccessible();
  await look(page, '42-comparar');

  await page.getByRole('radio', { name: 'PRE' }).check({ force: true });
  if (isPhone(page)) {
    await press(page, 'Más');
    await press(page, 'Exportar .env');
  } else await press(page, 'Exportar');
  const dialog = page.getByRole('dialog', { name: 'Exportar' });
  await expect(dialog.getByText('No se exporta')).toHaveCount(1);
  await nexus.expectAccessible();
  await look(page, '43-exportar');
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Exportar .env' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('pre.env');
  const text = await readFile(await download.path(), 'utf8');
  expect(text).toContain('LOG_LEVEL=debug\n');
  expect(text).toContain(`MONGO_DOCKER_URI='${values['MONGO_DOCKER_URI']}'\n`);
  expect(text).not.toContain('ENCRYPTION_KEY');
  await expect(page.getByText('pre.env descargado sin cifrar')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '44-exportado');
  await press(page, 'Hecho');
});

test('changes the code with and without the old one', async ({ nexus, page }) => {
  await enter(nexus);
  await addAuthenticator(page);
  const vault = await VaultApi.start(page);
  await addPasskey(page);
  await page.goto('/account/recovery');
  await press(page, 'Crear código');
  const code = await createCode(page);
  await expect(page.getByText('Código guardado')).toBeVisible();
  await vault.fill();

  await page.getByRole('link', { name: 'Cambiar código' }).click();
  await nexus.expectAccessible();
  await look(page, '50-cambiar');
  await page.getByLabel('Código actual').fill(code);
  await press(page, 'Continuar');
  await expect(page.getByText('4 de 4')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '51-codigo-nuevo');
  const first = vault.recovery?.recipient;
  await press(page, 'Ya lo tengo guardado');
  await expect(page.getByText('Código guardado')).toBeVisible();
  expect(vault.recovery?.recipient).not.toBe(first);

  await page.getByRole('link', { name: 'Cambiar código' }).click();
  await press(page, 'No lo tengo');
  await expect(page.getByText('Vuelve a escribir 1 oculto')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '52-ocultos');
  await press(page, 'Escribir ENCRYPTION_KEY');
  await page.getByLabel('Valor').fill('ejemplo-nuevo');
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Escrito')).toBeVisible();
  await press(page, 'Crear código nuevo');
  await press(page, 'Ya lo tengo guardado');
  await expect(page.getByText('Código guardado')).toBeVisible();
  expect(vault.version).toBe(14);
  await page.goto(home);
  await press(page, 'Ver ORS_API_KEY');
  await expect(page.getByText(values['ORS_API_KEY'] ?? '').filter(visible)).toBeVisible();
});

test('recovers the secrets after losing the passkeys', async ({ nexus, page }) => {
  await enter(nexus);
  const { client, authenticatorId } = await addAuthenticator(page);
  const vault = await VaultApi.start(page);
  await addPasskey(page);
  await page.goto('/account/recovery');
  await press(page, 'Crear código');
  const code = await createCode(page);
  await expect(page.getByText('Código guardado')).toBeVisible();
  await vault.fill();
  const [lost] = Object.keys(vault.keys);

  await client.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
  await addAuthenticator(page);
  await addPasskey(page);
  await page.goto(home);
  await press(page, 'Ver ORS_API_KEY');
  await expect(page.getByText('Este dispositivo no abre secretos')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '60-no-abre');
  await page.getByRole('link', { name: 'Usar código de recuperación' }).click();
  await page.getByLabel('Código', { exact: true }).fill(code);
  await press(page, 'Continuar');
  await expect(page.getByText('Código correcto')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '61-activar');
  await press(page, 'Activar passkey');
  await expect(page.getByText('4 de 4')).toBeVisible();
  await press(page, 'Ya lo tengo guardado');
  await expect(page.getByText('Secretos recuperados')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copiar orden' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '62-recuperados');
  expect(Object.keys(vault.keys)).not.toContain(lost);
  await page.getByRole('link', { name: 'Ver configuración' }).filter(visible).click();
  await press(page, 'Ver ORS_API_KEY');
  await expect(page.getByText(values['ORS_API_KEY'] ?? '').filter(visible)).toBeVisible();
});

test('creates the missing code without losing the import', async ({ nexus, page }) => {
  await enter(nexus);
  await addAuthenticator(page);
  await VaultApi.start(page);
  await addPasskey(page);
  await page.goto(`${home}/import?environment=pre`);
  await page.getByLabel('Archivo .env').setInputFiles({
    name: 'pre.env',
    mimeType: 'text/plain',
    buffer: Buffer.from('NEW_API_KEY=ejemplo\n'),
  });
  await expect(page.getByText('Falta el código de recuperación')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar 1' }).filter(visible)).toBeDisabled();
  await nexus.expectAccessible();
  await look(page, '70-falta-codigo');
  await press(page, 'Crear código');
  await createCode(page);
  await expect(page.getByRole('heading', { name: 'Revisar .env' })).toBeVisible();
  await expect(page.getByText('Falta el código de recuperación')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Guardar 1' }).filter(visible)).toBeEnabled();
});
