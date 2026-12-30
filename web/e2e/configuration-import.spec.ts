import type { Page } from '@playwright/test';
import { configured, pre } from './configuration-api';
import { expect, type Nexus, PASSWORD, test } from './fixtures';
import { failure, SetupApi } from './setup-api';

const home = '/components/c1/configuration';
const saving = `PUT ${home}/pre/changes`;
const proposing = `POST ${home}/pre/specification`;
const empty = { ...pre, published: null, declared: false, variables: [] };
const none = () => ({ status: 204 });

const file = `API_PORT=3303
CORS_ORIGINS=https://pre.radar.example
LOG_LEVEL=debug
ENCRYPTION_KEY=ejemplo-uno
MONGO_DOCKER_URI=mongodb://ejemplo
ORS_API_KEY=ejemplo-dos
SUPPORT_NAME=Equipo Radar
JWT_PRIVATE_KEY_PATH=certs/jwtRS256.key
`;
const upload = (name: string, text: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(text),
});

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

test('imports a file and undoes it', async ({ nexus, page }) => {
  await enter(nexus);
  const api = await SetupApi.start(page, {
    ...configured,
    [`GET ${home}/pre`]: empty,
    [saving]: none,
    [proposing]: { number: 24, url: 'https://github.com/acme/radar-api/pull/24' },
    [`POST ${home}/pre/discard`]: none,
  });
  await page.goto(home);
  await page.getByRole('link', { name: 'Importar .env' }).click();
  await expect(page.getByRole('radio', { name: 'PRE' })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  await nexus.expectAccessible();
  await look(page, '20-elegir');

  await page.getByLabel('Archivo .env').setInputFiles(upload('pre.env', file));
  await expect(page.getByRole('heading', { name: 'Revisar .env' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Todas/ })).toContainText('8');
  await expect(page.getByText('ejemplo-dos')).toHaveCount(0);
  const visible = { visible: true };
  await page.getByRole('button', { name: 'Ver ORS_API_KEY' }).filter(visible).click();
  await expect(page.getByText('ejemplo-dos').filter(visible)).toBeVisible();
  await page.getByRole('button', { name: 'Tapar ORS_API_KEY' }).filter(visible).click();

  const kinds = (name: string) =>
    page.getByRole('group', { name: `Tipo de ${name}` }).filter(visible);
  await kinds('ORS_API_KEY').getByText('Configuración', { exact: true }).click();
  const warning = page.getByRole('dialog', { name: 'Pasar ORS_API_KEY a configuración' });
  await expect(warning.getByText('Quedará sin cifrar en GitHub')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '21-sin-cifrar');
  await warning.getByRole('button', { name: 'Cancelar' }).click();
  await expect(kinds('ORS_API_KEY').getByRole('radio', { name: 'Secreto' })).toBeChecked();
  await kinds('SUPPORT_NAME').getByText('Configuración', { exact: true }).click();
  await page.getByRole('button', { name: 'Pasar a configuración' }).click();

  await expect(page.getByText('Sin archivo')).toBeVisible();
  await page
    .getByLabel('Archivo de JWT_PRIVATE_KEY')
    .setInputFiles(upload('jwtRS256.key', 'línea 1\nlínea 2\n'));
  await expect(page.getByText('jwtRS256.key', { exact: true })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '22-revisar');

  await page.getByRole('button', { name: 'Guardar 9' }).click();
  await expect(page.getByText('9 guardadas y nexus.yaml en la PR 24')).toBeVisible();
  await look(page, '23-guardadas');
  const [sent] = api.sent(saving) as { changes: Record<string, object> }[];
  expect(sent?.changes['SUPPORT_NAME']).toEqual({
    kind: 'value',
    value: 'Equipo Radar',
  });
  expect(sent?.changes['ENCRYPTION_KEY']).toMatchObject({ kind: 'secret', hidden: true });
  expect(sent?.changes['JWT_PRIVATE_KEY']).toMatchObject({ kind: 'secret', hidden: false });
  expect(JSON.stringify(sent)).not.toMatch(/ejemplo|línea/);
  const [proposed] = api.sent(proposing) as { variables: Record<string, object> }[];
  expect(proposed?.variables['JWT_PRIVATE_KEY']).toMatchObject({ secret: true, file: true });
  expect(JSON.stringify(proposed)).not.toMatch(/ejemplo|3303/);

  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(() => api.sent(`POST ${home}/pre/discard`).length).toBe(1);
  await expect(page.getByRole('heading', { name: 'PRE no tiene variables' })).toBeVisible();
});

test('does not declare a file that was not chosen', async ({ nexus, page }) => {
  await enter(nexus);
  const api = await SetupApi.start(page, {
    ...configured,
    [`GET ${home}/pre`]: empty,
    [saving]: none,
    [proposing]: { number: 24, url: 'https://github.com/acme/radar-api/pull/24' },
  });
  await page.goto(`${home}/import?environment=pre`);
  await page.getByLabel('Archivo .env').setInputFiles(upload('pre.env', file));
  await expect(page.getByText('Sin archivo')).toBeVisible();
  await page.getByRole('button', { name: 'Guardar 8' }).click();
  await expect(page.getByText('8 guardadas y nexus.yaml en la PR 24')).toBeVisible();
  const [proposed] = api.sent(proposing) as { variables: Record<string, object> }[];
  expect(Object.keys(proposed?.variables ?? {})).toHaveLength(8);
  expect(proposed?.variables).not.toHaveProperty('JWT_PRIVATE_KEY');
});

test('tells which lines have to be corrected', async ({ nexus, page }) => {
  await enter(nexus);
  await SetupApi.start(page, configured);
  await page.goto(`${home}/import?environment=pro`);
  await expect(page.getByRole('radio', { name: 'PRO' })).toBeChecked();
  const picker = page.getByLabel('Archivo .env');
  await picker.setInputFiles(upload('pro.env', 'A=1\nORS_API KEY=x\nPUBLIC_URL=https://$HOST'));
  await expect(page.getByText('2 líneas por corregir')).toBeVisible();
  await expect(page.getByText('Usa $ de otra variable')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '24-errores');
  await picker.setInputFiles(upload('vacio.env', '# nada\n'));
  await expect(page.getByText('No tiene variables')).toBeVisible();
});

test('pastes only what changes and keeps it when it cannot be saved', async ({ nexus, page }) => {
  await enter(nexus);
  const api = await SetupApi.start(page, {
    ...configured,
    [saving]: failure('providerRejected'),
  });
  await page.goto(home);
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'Más' }).click();
    await page.getByRole('link', { name: 'Importar .env' }).click();
  } else await page.getByRole('link', { name: 'Importar' }).click();
  await page.getByLabel('Pegar').fill('API_PORT=3303\nLOG_LEVEL=info\nORS_API_KEY=ejemplo');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByText('Igual', { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(page.getByRole('switch', { name: 'Crear nexus.yaml' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Guardar 2' }).click();
  await expect(page.getByRole('alert').filter({ visible: true })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '25-fallo');
  api.answer(saving, none);
  await page.getByRole('button', { name: 'Guardar 2' }).click();
  await expect(page.getByText('2 guardadas')).toBeVisible();
  await page.goto(`${home}/import?step=review`);
  await expect(page.getByRole('heading', { name: 'Importar .env' })).toBeVisible();
});
