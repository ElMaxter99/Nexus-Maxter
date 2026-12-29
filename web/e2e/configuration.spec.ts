import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import { changedPre, configured, pre } from './configuration-api';
import { expect, type Nexus, PASSWORD, test } from './fixtures';
import { failure, SetupApi } from './setup-api';

const home = '/components/c1/configuration';
const none = () => ({ status: 204 });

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

async function add(page: Page) {
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'Más' }).click();
    await page.getByRole('button', { name: 'Añadir variable' }).click();
  } else await page.getByRole('link', { name: 'Añadir' }).click();
  return page.getByRole('dialog', { name: 'Añadir variable' });
}

test('shows, compares and dates the configuration', async ({ nexus, page }) => {
  await enter(nexus);
  await SetupApi.start(page, configured);
  await page.goto('/components/c1');
  const entry = page.getByRole('link', { name: /Configuración\s+8 variables en PRE · 6 en PRO/ });
  await expect(entry).toContainText('Falta 1');
  await nexus.expectAccessible();
  await look(page, '01-componente');
  await entry.click();

  await expect(page.getByText('Versión 12')).toBeVisible();
  const secrets = page.getByRole('region', { name: 'Secretos' });
  await expect(secrets.getByText('Oculto').filter({ visible: true })).toHaveCount(1);
  if (!isPhone(page)) {
    await expect(page.getByRole('row', { name: /CORS_ORIGINS/ })).toContainText('20 dic');
  }
  await nexus.expectAccessible();
  await look(page, '02-lista');

  await page.getByRole('radio', { name: 'PRO' }).check({ force: true });
  await expect(page.getByText('Falta', { exact: true }).filter({ visible: true })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '03-falta');

  await page.getByRole('radio', { name: 'Comparar' }).check({ force: true });
  await expect(page.getByText('Falta en PRO').filter({ visible: true })).toHaveCount(2);
  await nexus.expectAccessible();
  await look(page, '04-comparar');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Comparar' })).toBeChecked();
});

test('adds a secret that Nexus cannot read', async ({ nexus, page }) => {
  await enter(nexus);
  const saving = 'PUT /components/c1/configuration/pre/changes';
  const api = await SetupApi.start(page, { ...configured, [saving]: none });
  await page.goto(home);
  const form = await add(page);
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(form.getByText('Escribe un nombre')).toBeVisible();
  await expect(form.getByText('Escribe un valor')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '05-error');

  await form.getByLabel('Nombre').fill('geo_ip_api_key');
  await form.getByRole('radio', { name: 'Secreto' }).check({ force: true });
  await form.getByLabel('Valor', { exact: true }).fill('ejemplo-de-clave');
  await form.getByRole('switch', { name: 'Ver después en Nexus' }).click();
  await nexus.expectAccessible();
  await look(page, '06-secreto');
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(form).toBeHidden();
  const [sent] = api.sent(saving) as { changes: Record<string, { value: string }> }[];
  expect(sent?.changes['GEO_IP_API_KEY']).toMatchObject({ kind: 'secret', hidden: true });
  expect(JSON.stringify(sent)).not.toContain('ejemplo-de-clave');
  expect(sent?.changes['GEO_IP_API_KEY']?.value).toContain('BEGIN AGE ENCRYPTED FILE');
});

test('changes and deletes a variable', async ({ nexus, page }) => {
  await enter(nexus);
  const saving = 'PUT /components/c1/configuration/pre/changes';
  const api = await SetupApi.start(page, { ...configured, [saving]: none });
  await page.goto(home);
  await page.getByRole('link', { name: 'Editar LOG_LEVEL' }).click();
  const form = page.getByRole('dialog', { name: 'Cambiar variable' });
  await expect(form.getByLabel('Valor nuevo')).toHaveValue('debug');
  await form.getByLabel('Valor nuevo').fill('info');
  await look(page, '07-cambiar');
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('link', { name: 'Editar LOG_LEVEL' })).toBeFocused();

  await page.getByRole('link', { name: 'Editar ORS_API_KEY' }).click();
  const secret = page.getByRole('dialog', { name: 'Cambiar secreto' });
  await expect(secret.getByLabel('Valor nuevo')).toHaveValue('');
  await page.goBack();
  await expect(secret).toBeHidden();
  await page.goForward();
  await secret.getByRole('button', { name: 'Borrar' }).click();
  await expect(secret).toBeHidden();
  expect(api.sent(saving)).toEqual([
    { changes: { LOG_LEVEL: { kind: 'value', value: 'info' } } },
    { changes: { ORS_API_KEY: { kind: 'removed' } } },
  ]);
});

test('publishes the changes signed with a passkey', async ({ browserName, nexus, page }) => {
  test.skip(browserName !== 'chromium', 'The virtual passkeys are only in Chromium');
  await enter(nexus);
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const publishing = 'POST /components/c1/configuration/pre/publication';
  const api = await SetupApi.start(page, {
    ...configured,
    'GET /components/c1/configuration/pre': changedPre,
    [publishing]: failure('repositoryChanged', {}, 409),
  });
  await page.goto(home);
  await expect(page.getByText('Cambiada').filter({ visible: true })).toHaveCount(2);
  await look(page, '08-cambios');
  await page.getByRole('link', { name: 'Revisar 2 cambios' }).click();
  await expect(page.getByText('− debug')).toBeVisible();
  await expect(page.getByText('+ info')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '09-revisar');

  const publish = page.getByRole('button', { name: 'Publicar' });
  await publish.click();
  await expect(page.getByText('Todavía no tienes una passkey')).toBeVisible();
  await nexus.expectAccessible();

  await page.goto('/account/passkeys');
  await page.getByRole('button', { name: 'Añadir passkey' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click();
  await page.goto(`${home}/pre/review`);
  await publish.click();
  await expect(page.getByText('Hay una versión más nueva')).toBeVisible();
  await expect(publish).toBeDisabled();
  await nexus.expectAccessible();
  await look(page, '10-conflicto');

  await page.getByRole('button', { name: 'Actualizar' }).click();
  api.answer(publishing, failure('providerRejected'));
  await publish.click();
  await expect(page.getByText('No se ha publicado')).toBeVisible();
  await look(page, '11-error');
  api.answer(publishing, { version: 13 });
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('Versión 13 publicada')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desplegar en PRE' })).toBeVisible();
  await look(page, '12-publicada');

  const sent = api.sent(publishing).at(-1) as {
    base: string;
    manifest: string;
    answer: { response: { clientDataJSON: string } };
  };
  expect(sent.base).toBe('pre-12');
  expect(JSON.parse(sent.manifest)).toMatchObject({ version: 13, path: 'radar/api/pre' });
  const signed = Buffer.from(sent.answer.response.clientDataJSON, 'base64url').toString();
  expect(JSON.parse(signed).challenge).toBe(
    createHash('sha256').update(sent.manifest).digest('base64url'),
  );
});

test('discards the changes', async ({ nexus, page }) => {
  await enter(nexus);
  const api = await SetupApi.start(page, {
    ...configured,
    'GET /components/c1/configuration/pre': changedPre,
    'POST /components/c1/configuration/pre/discard': none,
  });
  await page.goto(`${home}/pre/review`);
  await expect(page.getByText('+ info')).toBeVisible();
  api.answer('GET /components/c1/configuration/pre', pre);
  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect(page.getByRole('link', { name: 'Editar LOG_LEVEL' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Revisar/ })).toBeHidden();
});

test('recovers an earlier version', async ({ nexus, page }) => {
  await enter(nexus);
  const commit = '11'.padStart(40, '0');
  const restoring = `POST /components/c1/configuration/pre/versions/${commit}/restore`;
  const api = await SetupApi.start(page, { ...configured, [restoring]: none });
  await page.goto(home);
  await page.getByRole('link', { name: /Versión 12/ }).click();
  await expect(page.getByText('3 variables')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '13-versiones');
  await page.getByRole('button', { name: 'Recuperar la versión 11' }).click();
  await expect(page.getByRole('heading', { name: 'Revisar cambios' })).toBeVisible();
  expect(api.sent(restoring)).toHaveLength(1);

  api.answer('GET /components/c1/configuration/pre', changedPre);
  await page.goto(`${home}/pre/versions`);
  await page.getByRole('button', { name: 'Recuperar la versión 11' }).click();
  await expect(page.getByText('Publica o descarta antes los cambios')).toBeVisible();
  expect(api.sent(restoring)).toHaveLength(1);
});

test('tells what is missing before there is anything', async ({ nexus, page }) => {
  await enter(nexus);
  const reading = 'GET /components/c1/configuration/pre';
  const api = await SetupApi.start(page, { ...configured, [reading]: 'pending' });
  await page.goto(home);
  await expect(page.locator('[aria-busy="true"]')).toBeVisible();
  await look(page, '14-cargando');
  api.answer(reading, failure('repositoryNotReady', { reason: 'registry' }, 409));
  await page.reload();
  await expect(page.getByText('Falta registry.yaml en nexus-config')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '15-error');
  api.answer(reading, { ...pre, published: null, variables: [] });
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('heading', { name: 'PRE no tiene variables' })).toBeVisible();
  await expect(page.getByText('Sin publicar')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '16-vacio');
  await page.getByRole('link', { name: 'Añadir una' }).click();
  await expect(page.getByRole('dialog', { name: 'Añadir variable' })).toBeVisible();
});
