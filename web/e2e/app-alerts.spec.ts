import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

type Answer = 'granted' | 'denied';

/** Browsers under test have no push service, so this stands in for the one of a real device. */
async function installApp(page: Page, answer: Answer = 'granted') {
  await page.addInitScript((answer) => {
    const encode = (bytes: ArrayBuffer | Uint8Array) =>
      btoa(String.fromCharCode(...new Uint8Array(bytes)))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '');
    const stored = () => {
      const keys = JSON.parse(localStorage.getItem('test.push') ?? 'null');
      return keys && { endpoint: keys.endpoint, toJSON: () => ({ keys }) };
    };
    const pushManager = {
      getSubscription: async () => stored(),
      subscribe: async () => {
        const curve = { name: 'ECDH', namedCurve: 'P-256' };
        const { publicKey } = await crypto.subtle.generateKey(curve, true, ['deriveBits']);
        const p256dh = encode(await crypto.subtle.exportKey('raw', publicKey));
        const auth = encode(crypto.getRandomValues(new Uint8Array(16)));
        const endpoint = `https://web.push.apple.com/${crypto.randomUUID()}`;
        localStorage.setItem('test.push', JSON.stringify({ endpoint, p256dh, auth }));
        return stored();
      },
    };
    const registration = { pushManager, addEventListener: () => {} };
    const worker = Object.assign(new EventTarget(), {
      controller: null,
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
      register: async () => registration,
    });
    const permission = 'test.permission';
    const notification = {
      get permission() {
        return localStorage.getItem(permission) ?? 'default';
      },
      requestPermission: async () => {
        localStorage.setItem(permission, answer);
        return answer;
      },
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: worker });
    Object.defineProperty(navigator, 'standalone', { value: true });
    Object.defineProperty(window, 'PushManager', { value: class {} });
    Object.defineProperty(window, 'Notification', { value: notification });
  }, answer);
}

async function enter(nexus: Nexus) {
  const account = await nexus.account({
    username: 'ana',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await nexus.signIn(account);
}

const activate = (page: Page) => page.getByRole('button', { name: 'Activar los avisos en la app' });
const inApp = (page: Page) => page.getByRole('switch', { name: /en la app/ });
const channel = (page: Page) => page.getByRole('link', { name: /^App .*Activo/ });

test('activates the alerts on this device and chooses them', async ({ nexus, page }) => {
  await installApp(page);
  await enter(nexus);
  await page.goto('/settings/alerts');
  await expect(activate(page)).toBeVisible();
  await expect(inApp(page)).toHaveCount(0);
  await nexus.expectAccessible();

  await activate(page).click();
  await expect(page.getByText('Avisos activados')).toBeVisible();
  await expect(channel(page)).toBeVisible();
  await expect(inApp(page)).toHaveCount(5);
  await nexus.expectAccessible();

  const success = page.getByRole('switch', { name: 'Despliegue correcto en la app' });
  await expect(success).toBeChecked();
  const saved = page.waitForResponse('**/api/push/alerts');
  await success.click();
  expect((await saved).ok()).toBe(true);
  await page.locator('button:visible', { hasText: 'Enviar prueba' }).click();
  await expect(page.getByText('Prueba enviada')).toBeVisible();
  await page.reload();
  await expect(success).not.toBeChecked();

  await channel(page).click();
  const here = page.getByRole('switch', { name: /^Este/ });
  await expect(here).toBeChecked();
  await expect(page.getByText('Avisos en la app')).toBeVisible();
  await nexus.expectAccessible();
  await here.click();
  await expect(here).not.toBeChecked();
  await expect(here).toBeEnabled();
  await here.click();
  await expect(page.getByText('Avisos activados')).toBeVisible();
  await here.click();
  await expect(here).not.toBeChecked();
  await page.getByRole('link', { name: /^Volver/ }).click();
  await expect(activate(page)).toBeVisible();
});

test('removes another device', async ({ nexus, page }) => {
  await installApp(page);
  await enter(nexus);
  await page.goto('/settings/alerts');
  await activate(page).click();
  await expect(channel(page)).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('test.push'));
  await page.goto('/settings/alerts');
  await expect(activate(page)).toBeVisible();
  await expect(inApp(page)).toHaveCount(5);
  await nexus.expectAccessible();
  await activate(page).click();
  await channel(page).click();
  await expect(page.getByText('Activado hoy')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: /^Quitar/ }).click();
  await expect(page.getByText('Activado hoy')).toHaveCount(0);
  await expect(page.getByRole('switch', { name: /^Este/ })).toBeChecked();
});

test('explains how to allow them once blocked', async ({ nexus, page }) => {
  await installApp(page, 'denied');
  await enter(nexus);
  await page.goto('/settings/alerts');
  await activate(page).click();
  await expect(page.getByText('Bloqueados')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Permitir los avisos en la app' }).click();
  await expect(page.getByRole('dialog', { name: /^Permitir en el/ })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Entendido' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('says when they cannot be activated', async ({ nexus, page }) => {
  await installApp(page);
  await enter(nexus);
  await page.route('**/api/push/devices', (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto('/settings/alerts');
  await activate(page).click();
  await expect(page.getByText('No se han podido activar')).toBeVisible();
  await expect(activate(page)).toBeEnabled();
});

test('recovers when the devices do not load', async ({ nexus, page }) => {
  await installApp(page);
  await enter(nexus);
  await page.route('**/api/push', (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto('/settings/alerts/app');
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await nexus.expectAccessible();
  await page.unroute('**/api/push');
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('Dispositivos', { exact: true })).toBeVisible();
});

test('asks an iPhone to install Nexus first', async ({ nexus, page }) => {
  await enter(nexus);
  const isPhone = await page.evaluate(() => navigator.userAgent.includes('iPhone'));
  test.skip(!isPhone, 'Only Safari on iOS needs it');
  await page.goto('/settings/alerts');
  await page.getByRole('button', { name: 'Instalar la app' }).click();
  await expect(page.getByRole('dialog', { name: 'Instalar en el iPhone' })).toBeVisible();
  await nexus.expectAccessible();
});
