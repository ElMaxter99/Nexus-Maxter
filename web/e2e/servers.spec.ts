import { createHmac } from 'node:crypto';
import type { Page } from '@playwright/test';
import { drawQr, installCamera, lookAt } from './camera';
import { configured, pre, pro } from './configuration-api';
import { expect, type Nexus, PASSWORD, test } from './fixtures';
import { failure, SetupApi } from './setup-api';

const ID = '0b7c1d0e-1111-4222-8333-444455556666';
const KEY = '7Q2MX94TBH3WPC9RVA6KD8E5ZZ';
const LINK = `GET /links/${ID}`;
const home = '/components/c1/configuration';
const connect = `${home}/connect?environment=pre`;
const linked = `${connect}&link=${ID}#${KEY}`;
const raspberry = {
  name: 'raspberrypi',
  passkey: 'iPhone de Maxter',
  version: 12,
  appliedAt: '2026-12-30T09:42:00Z',
};
const machine = {
  name: 'raspberrypi',
  user: 'pi',
  folder: '/home/pi/apps/radar-api',
  system: 'linux',
  recipient: pre.recipients.server,
};
const compared = {
  phase: 'compared',
  version: 12,
  total: 14,
  differences: [
    { name: 'CORS_ORIGINS', change: 'changed' },
    { name: 'GEO_IP_API_KEY', change: 'added' },
    { name: 'OLD_WEBHOOK_URL', change: 'removed' },
  ],
};
const link = (status: string, report: object | null = null, more = {}) => ({
  id: ID,
  status,
  machine,
  report,
  place: null,
  passkey: null,
  isGone: false,
  secondsLeft: 581,
  ...more,
});
const preparation = {
  statement: '{"format":1}',
  path: 'radar/api/pre',
  taken: null,
  signers: [],
};
const approval = `GET /links/${ID}/approval`;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

async function enter(nexus: Nexus) {
  const account = { username: 'ana', password: PASSWORD, secondFactor: 'app' as const };
  await nexus.signIn(await nexus.account(account));
}

async function addPasskey(page: Page) {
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
  await page.goto('/account/passkeys');
  await page.getByRole('button', { name: 'Añadir passkey' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

async function look(page: Page, name: string) {
  const directory = process.env['SCREENSHOTS'];
  if (!directory) return;
  await page.waitForTimeout(300);
  const device = isPhone(page) ? 'movil' : 'escritorio';
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.screenshot({ path: `${directory}/${name}-${device}.png`, fullPage: true });
}

test('scans the QR of a server', async ({ nexus, page }) => {
  await SetupApi.start(page, {
    ...configured,
    [LINK]: link('waiting'),
    [approval]: preparation,
  });
  await installCamera(page);
  await enter(nexus);
  await page.goto(home);
  await expect(page.getByText('Servidor sin conectar')).toBeVisible();
  await expect(page.getByText('Versión 12 sin desplegar')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '01-sin-conectar');
  await page.getByRole('link', { name: 'Conectar', exact: true }).click();

  await expect(page.getByRole('group', { name: 'Orden' })).toHaveText('nexus-config link');
  await nexus.expectAccessible();
  await look(page, '02-lanzar');
  await button(page, isPhone(page) ? 'Escanear QR' : 'Usar la cámara').click();
  await expect(page.getByText('Apunta al QR de la terminal')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '03-camara');
  await lookAt(page, drawQr(`${new URL(page.url()).origin}/link/${ID}#${KEY}`));

  await expect(page.getByText('¿Es tu servidor?')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`link=${ID}#${KEY}$`));
  await expect(page.getByText('/home/pi/apps/radar-api')).toBeVisible();
  await expect(button(page, 'Vincular')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '04-pregunta');
});

test('applies the changes and waits for the restart', async ({ nexus, page }) => {
  let current = link('approved');
  const applying = `POST /links/${ID}/application`;
  const api = await SetupApi.start(page, {
    ...configured,
    [LINK]: () => ({ body: current }),
    [applying]: () => {
      current = link('working', { ...compared, phase: 'restarting' });
      return { status: 204 };
    },
  });
  await enter(nexus);
  await page.goto(linked);
  await expect(page.getByText('Comparando')).toBeVisible();
  await look(page, '05-comparando');
  current = link('working', compared);
  await expect(page.getByText('3 de 14')).toBeVisible();
  const apply = button(page, 'Aplicar y reiniciar PRE');
  await expect(apply).toBeDisabled();
  await button(page, 'Conservar').click();
  await expect(button(page, 'Conservar')).toHaveAttribute('aria-pressed', 'true');
  await nexus.expectAccessible();
  await look(page, '06-cambios');
  await apply.click();
  await expect(page.getByText('Arrancando en raspberrypi')).toBeVisible();
  expect(api.sent(applying)).toEqual([{ version: 12, kept: ['OLD_WEBHOOK_URL'] }]);
  await nexus.expectAccessible();
  await look(page, '07-arrancando');

  current = link('finished', { ...compared, phase: 'finished', restarted: true });
  await expect(page.getByText('PRE conectado y funcionando')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '08-listo');
  await expect(page.getByRole('link', { name: 'Conectar PRO' })).toBeVisible();
});

test('approves the server with a passkey', async ({ browserName, nexus, page }) => {
  test.skip(browserName !== 'chromium', 'The virtual passkeys are only in Chromium');
  let current = link('waiting');
  let signers: object[] = [];
  const approving = `POST /links/${ID}/approval`;
  const api = await SetupApi.start(page, {
    ...configured,
    [LINK]: () => ({ body: current }),
    [approval]: () => ({ body: { ...preparation, signers } }),
    [approving]: () => {
      current = link('approved');
      return { status: 204 };
    },
  });
  await enter(nexus);
  await addPasskey(page);
  const [{ id }] = await (await page.request.get('/api/account/passkeys')).json();
  const signer = { id, publicKey: 'clave-mac' };
  signers = [{ name: 'Mac', publishes: true, signer }];

  await page.goto(linked);
  await button(page, 'Vincular').click();
  await expect(page.getByText('Comparando')).toBeVisible();
  const [sent] = api.sent(approving) as { endorsement: string; mac: string }[];
  expect(JSON.parse(sent?.endorsement ?? '')).toEqual({
    statement: preparation.statement,
    signers: [signer],
  });
  expect(sent?.mac).toBe(
    createHmac('sha256', KEY)
      .update(sent?.endorsement ?? '')
      .digest('base64'),
  );
  expect(JSON.stringify(api.requests)).not.toContain(KEY);

  current = link('waiting');
  await page.goto('about:blank');
  await page.goto(`${connect}&link=${ID}`);
  await button(page, 'Vincular').click();
  await expect(page.getByText('P9DC-WMCF')).toBeVisible();
  await expect(page.getByText('Confírmalo en la terminal')).toBeVisible();
  expect(api.sent(approving)).toHaveLength(2);
  expect(api.sent(approving)[1]).toMatchObject({ mac: null });
  await nexus.expectAccessible();
  await look(page, '09-terminal');
});

test('gives an order to paste and accepts a code', async ({ nexus, page }) => {
  let lookup = '';
  const ordering = 'POST /links/orders';
  const api = await SetupApi.start(page, {
    ...configured,
    [ordering]: () => ({ body: { id: ID, secondsLeft: 900 } }),
    'POST /links/find': failure('invalidCode', {}, 401),
    [LINK]: link('ordered', null, {
      machine: null,
      place: { componentId: 'c1', environment: 'pre', path: 'radar/api/pre' },
    }),
  });
  await enter(nexus);
  await page.goto(connect);
  await page.getByRole('radio', { name: 'Pegar orden' }).check({ force: true });
  const order = page.getByRole('group', { name: 'Orden' });
  await expect(order).toContainText(/install\.sh radar\/api\/pre (\w{5}-){4}\w{5}$/);
  await expect(page.getByText('Esperando al servidor')).toBeVisible();
  [{ lookup }] = api.sent(ordering) as [{ lookup: string }];
  const code = ((await order.textContent()) ?? '').split(' ').at(-1)?.replaceAll('-', '') ?? '';
  expect(code.slice(0, 10)).toBe(lookup);
  expect(JSON.stringify(api.sent(ordering))).not.toContain(code.slice(10));
  await nexus.expectAccessible();
  await look(page, '10-orden');
  await page.getByRole('radio', { name: 'Windows' }).check({ force: true });
  await expect(order).toContainText('install.ps1');
  await look(page, '11-windows');

  await page.getByRole('radio', { name: 'Escanear QR' }).check({ force: true });
  await button(page, 'Escribir código').click();
  await page.getByLabel('Código de la terminal').fill('hktd4829');
  await expect(page.getByLabel('Código de la terminal')).toHaveValue('HKTD-4829');
  await button(page, 'Continuar').click();
  await expect(page.getByText('Código incorrecto')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '12-codigo');
});

type See = (next: object | null, text: string, name: string) => Promise<void>;

async function openWith(nexus: Nexus, page: Page, taken: () => object | null): Promise<See> {
  let current: object | null = null;
  await SetupApi.start(page, {
    ...configured,
    [LINK]: () =>
      current ? { body: current } : { status: 410, body: { code: 'accessRequestExpired' } },
    [approval]: () => ({ body: { ...preparation, taken: taken() } }),
  });
  await enter(nexus);
  return async (next, text, name) => {
    current = next;
    await page.goto('about:blank');
    await page.goto(linked);
    await expect(page.getByText(text)).toBeVisible();
    await nexus.expectAccessible();
    await look(page, name);
  };
}

test('says when a server cannot be linked', async ({ nexus, page }) => {
  let taken: object | null = { isUsed: false };
  const see = await openWith(nexus, page, () => taken);
  await see(link('waiting', null, { isGone: true }), 'El servidor ya no responde', '20-cerrada');
  await see(null, 'El QR ha caducado', '21-caducado');
  await see(link('waiting'), 'PRE ya está en otro servidor', '22-sustituir');
  await expect(button(page, 'Sustituir servidor')).toBeVisible();
  taken = { isUsed: true };
  await see(link('waiting'), 'PRE ya está en otro servidor', '23-ocupado');
  await expect(button(page, 'Sustituir servidor')).toBeHidden();
});

test('says when the changes are not applied', async ({ nexus, page }) => {
  const see = await openWith(nexus, page, () => null);
  const failed = (step: string) => link('failed', { ...compared, phase: 'failed', step });
  await see(failed('passkey'), 'El servidor no acepta esta passkey', '24-passkey');
  await see(failed('apply'), 'El .env anterior sigue puesto', '25-no-aplica');
  await see(failed('restart'), 'PRE no responde', '26-no-arranca');
  await see(link('finished', { phase: 'unpublished' }), 'Falta publicar PRE', '27-sin-publicar');
  await page.getByRole('link', { name: 'Ver configuración' }).click();
  await expect(page).toHaveURL(/configuration\?environment=pre/);
});

test('starts from the camera of the phone and warns about PRO', async ({ nexus, page }) => {
  const place = { componentId: 'c1', component: 'API', project: 'GasolinaRadar' };
  await SetupApi.start(page, {
    ...configured,
    [`GET ${home}/pre`]: { ...pre, server: raspberry },
    [`GET ${home}/pro`]: pro,
    [LINK]: link('waiting'),
    [approval]: preparation,
    'GET /links/places': [
      { ...place, environment: 'pre', server: 'raspberrypi' },
      { ...place, environment: 'pro', server: null },
    ],
  });
  await enter(nexus);
  await page.goto(`/link/${ID}#${KEY}`);
  await expect(page.getByRole('heading', { name: 'Conectar raspberrypi con' })).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '30-elegir');
  await page.getByRole('radio', { name: /PRE/ }).check();
  await button(page, 'Continuar').click();
  await expect(page.getByText('¿Es tu servidor?')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`connect.*link=${ID}#${KEY}$`));

  await page.goto(home);
  await expect(page.getByText('Versión 12 desplegada')).toBeVisible();
  await expect(page.getByText('Servidor sin conectar')).toBeHidden();
  await look(page, '31-desplegada');
  await page.getByRole('link', { name: 'raspberrypi' }).click();
  await expect(page.getByText('iPhone de Maxter')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '32-servidor');

  await page.goto(`${home}/connect?environment=pro`);
  await expect(page.getByText('1 variable de PRE no está en PRO')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '33-pro');
  await button(page, 'No hace falta').click();
  await expect(page.getByRole('group', { name: 'Orden' })).toBeVisible();
});
