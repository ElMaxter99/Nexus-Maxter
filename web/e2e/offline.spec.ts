import type { Page } from '@playwright/test';
import { test as base, expect, type Nexus, PASSWORD } from './fixtures';
import { openRelay } from './relay';

const test = base.extend<{ relay: Awaited<ReturnType<typeof openRelay>> }>({
  relay: async ({ baseURL }, use) => {
    const relay = await openRelay(baseURL as string);
    await use(relay);
    await relay.cut();
  },
});
test.use({ serviceWorkers: 'allow' });

const title = (page: Page, name: string) => page.getByRole('heading', { name, level: 1 });
const appSection = (page: Page) => page.getByRole('main');

async function openShop(nexus: Nexus, page: Page) {
  const account = await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' });
  await nexus.signIn(account);
  const project = await (await page.request.post(`/test/shop/${account.id}`)).text();
  const { components } = await (await page.request.get(`/api/projects/${project}`)).json();
  const web = components.find(({ name }: { name: string }) => name === 'Web').id as string;
  return { project, web };
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

async function seeShop(
  page: Page,
  { project, web }: { project: string; web: string },
  origin = '',
) {
  await page.goto(`${origin}/projects`);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  for (const [path, name] of [
    ['/projects', 'Proyectos'],
    [`/projects/${project}`, 'Tienda'],
    [`/components/${web}`, 'Web'],
  ] as const) {
    await page.goto(`${origin}${path}`);
    await expect(title(page, name)).toBeVisible();
    await expect(page.locator('.skeleton')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
  }
}

test('opens without connection and shows what was last seen', async ({ nexus, page, relay }) => {
  test.slow();
  const shop = await openShop(nexus, page);
  await seeShop(page, shop, relay.origin);

  await relay.cut();
  await page.addInitScript(setOnline, false);
  await page.goto(`${relay.origin}/projects`);
  await expect(page.getByText('Sin conexión', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Hoy, \d/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nuevo proyecto' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.getByRole('link', { name: 'Nuevo proyecto' }).click({ force: true });
  await expect(title(page, 'Proyectos')).toBeVisible();
  await nexus.expectAccessible();

  await page.getByRole('link', { name: /Tienda/ }).click();
  await expect(title(page, 'Tienda')).toBeVisible();
  await nexus.expectAccessible();
  await page.goto(`${relay.origin}/components/${shop.web}`);
  await expect(page.getByRole('button', { name: 'Pasar a PRO' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await nexus.expectAccessible();

  await page.getByRole('link', { name: 'Programados' }).click();
  await expect(page.getByRole('heading', { name: 'Esta página no está guardada' })).toBeVisible();
  await nexus.expectAccessible();

  await relay.restore();
  await page.evaluate(setOnline, true);
  await expect(page.getByText('Actualizado', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nada programado' })).toBeVisible();
  await expect(page.getByText('Actualizado', { exact: true })).toBeHidden();
});

test('chooses what stays on the device', async ({ nexus, page, relay }) => {
  await seeShop(page, await openShop(nexus, page), relay.origin);
  await page.goto(`${relay.origin}/settings/app`);
  await expect(appSection(page).getByText(/^Hoy, .* kB$/)).toBeVisible();
  await nexus.expectAccessible();
  await appSection(page).getByRole('button', { name: 'Borrar copia guardada' }).click();
  await expect(page.getByText('Copia borrada')).toBeVisible();
  await expect(appSection(page).getByText('Vacía')).toBeVisible();

  await appSection(page).getByRole('switch', { name: 'Ver sin conexión' }).click();
  await expect(appSection(page).getByText('Copia guardada')).toBeHidden();
  await relay.cut();
  await page.goto(`${relay.origin}/projects`);
  await expect(page.locator('nx-note').getByText('Sin conexión con Nexus')).toBeVisible();
});

test('erases the copy at sign-out', async ({ nexus, page }) => {
  await seeShop(page, await openShop(nexus, page));
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
  const copies = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith('nexus.copy')),
  );
  expect(copies).toEqual([]);
});

test('says that Nexus does not answer and tries again', async ({ nexus, page, relay }) => {
  await seeShop(page, await openShop(nexus, page), relay.origin);
  await relay.cut();
  await page.goto(`${relay.origin}/projects`);
  await expect(page.getByText('Nexus no responde')).toBeVisible();
  await expect(page.getByRole('link', { name: /Tienda/ })).toBeVisible();
  await nexus.expectAccessible();
  await relay.restore();
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('Actualizado', { exact: true })).toBeVisible();
});

test('explains how to install it on an iPhone', async ({ nexus, page }) => {
  await openShop(nexus, page);
  await page.goto('/settings/app');
  const isPhone = await page.evaluate(() => navigator.userAgent.includes('iPhone'));
  test.skip(!isPhone, 'Only Safari on iOS needs it');
  await appSection(page).getByRole('button', { name: 'Instalar' }).click();
  await expect(page.getByRole('dialog', { name: 'Instalar en el iPhone' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Entendido' }).click();
});

test('can be installed', async ({ page }) => {
  await page.goto('/login');
  const manifest = await page.locator('link[rel="manifest"]').getAttribute('href');
  const response = await page.request.get(`/${manifest}`);
  const { icons } = await response.json();
  for (const { src } of icons) {
    expect((await page.request.get(`/${src}`)).headers()['content-type']).toBe('image/png');
  }
});
