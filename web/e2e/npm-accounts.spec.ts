import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const button = (page: Page, name: string) => page.locator('button:visible', { hasText: name });
const title = (page: Page, name: string) => page.getByRole('heading', { name, level: 1 });
const checkbox = (page: Page, name: string | RegExp) => page.getByRole('checkbox', { name });

async function openShop(nexus: Nexus, page: Page) {
  const account = await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' });
  await nexus.signIn(account);
  return (await page.request.post(`/test/shop/${account.id}`)).text();
}

async function look(page: Page, name: string) {
  const directory = process.env['SCREENSHOTS'];
  if (!directory) return;
  const device = (page.viewportSize()?.width ?? 0) < 768 ? 'movil' : 'escritorio';
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${directory}/${name}-${device}.png` });
}

test('adds and removes npm accounts', async ({ nexus, page }) => {
  await openShop(nexus, page);
  await page.goto('/connections/npm');
  await expect(page.getByText('1 cuenta')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Quitar/ })).toHaveCount(0);
  await look(page, '1-una-cuenta');

  await page.getByRole('link', { name: 'Añadir cuenta' }).click();
  const field = page.getByLabel('Organización o usuario');
  await expect(field).toBeFocused();
  await expect(button(page, 'Añadir')).toBeDisabled();
  await nexus.expectAccessible();
  await field.fill('nadie');
  await page.keyboard.press('Enter');
  await expect(page.getByText('No existe en npm')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '2-no-existe');
  await field.fill('tienda');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Ya está añadida')).toBeVisible();
  await field.fill('@Ana-dev');
  await page.keyboard.press('Enter');

  await expect(page.getByText('ana-dev añadida')).toBeVisible();
  await expect(page.getByText('2 cuentas')).toBeVisible();
  const keys = page.getByText('Solo para paquetes nuevos');
  await expect(keys).toHaveCount(2);
  await expect(page.getByRole('main').getByRole('listitem')).toContainText([
    /Librerías.*4 · \d en uso/s,
    /Clave/,
    /Librerías.*3/s,
    /Clave/,
  ]);
  await nexus.expectAccessible();
  await look(page, '3-dos-cuentas');
  await page.goto('/settings/connections');
  await expect(page.getByRole('link', { name: /npm/ })).toContainText('2 cuentas');

  await page.goto('/connections/npm');
  await page.getByRole('button', { name: 'Quitar tienda' }).click();
  const inUse = page.getByRole('dialog', { name: 'tienda está en uso' });
  await expect(inUse.getByRole('listitem')).toContainText(/Tienda.*librería/s);
  await nexus.expectAccessible();
  await look(page, '4-en-uso');
  await inUse.getByRole('button', { name: 'Cerrar' }).click();

  await page.getByRole('button', { name: 'Quitar ana-dev' }).click();
  await nexus.expectAccessible();
  await look(page, '5-quitar');
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar' }).click();
  await expect(page.getByText('ana-dev quitada')).toBeVisible();
  await expect(page.getByText('1 cuenta')).toBeVisible();
});

test('finds the libraries of an account and adds them all', async ({ nexus, page }) => {
  const project = await openShop(nexus, page);
  const { origin } = new URL(page.url());
  const added = await page.request.put('/api/connections/npm', {
    data: { account: 'ana-dev' },
    headers: { origin },
  });
  expect(added.ok()).toBe(true);
  await page.goto(`/projects/${project}/libraries/new`);
  await expect(page.getByRole('group', { name: 'tienda' })).toBeVisible();
  await expect(checkbox(page, '@tienda/botones')).toHaveCount(0);
  await expect(button(page, 'Añadir')).toBeDisabled();
  await nexus.expectAccessible();
  await look(page, '6-librerias');

  const search = page.getByLabel('Buscar librerías');
  await search.fill('@ana dev');
  await expect(page.getByRole('group')).toHaveCount(1);
  await checkbox(page, 'Seleccionar todas').check();
  await expect(button(page, 'Añadir 2')).toBeEnabled();
  await nexus.expectAccessible();
  await look(page, '7-buscar');

  await search.fill('nada');
  await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible();
  await expect(button(page, 'Añadir 2')).toBeEnabled();
  await look(page, '8-sin-resultados');

  await search.fill('');
  await expect(checkbox(page, 'lector-tickets')).not.toBeChecked();
  await expect(checkbox(page, /^ana-dev/)).toHaveJSProperty('indeterminate', true);
  await search.focus();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Añadir 2')).toBeEnabled();
  await button(page, 'Añadir 2').click();
  await expect(page.getByText('2 librerías', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Ir al proyecto' }).click();
  await expect(page.getByRole('link', { name: /4 librerías/ })).toBeVisible();
});

test('keeps the other accounts when one does not answer', async ({ nexus, page }) => {
  const project = await openShop(nexus, page);
  const packages = '**/api/connections/npm/packages';
  await page.route(
    packages,
    (route) =>
      route.fulfill({
        json: [
          { account: 'ana-dev', packages: ['@ana-dev/avisos'] },
          { account: 'tienda', packages: null },
        ],
      }),
    { times: 1 },
  );
  await page.goto(`/projects/${project}/libraries/new`);
  await expect(page.getByText('Sin respuesta')).toBeVisible();
  await checkbox(page, '@ana-dev/avisos').check();
  await nexus.expectAccessible();
  await look(page, '9-sin-respuesta');
  await page.getByRole('button', { name: 'Reintentar tienda' }).click();
  await expect(page.getByRole('group', { name: 'tienda' })).toBeVisible();

  await page.route(
    '**/api/connections/npm',
    (route) =>
      route.fulfill({
        json: {
          libraries: 3,
          npmAccounts: [
            { name: 'ana-dev', libraries: 3, inUse: [] },
            { name: 'tienda', libraries: null, inUse: [] },
          ],
        },
      }),
    { times: 1 },
  );
  await page.goto('/connections/npm');
  await expect(page.getByText('Sin respuesta')).toBeVisible();
  await nexus.expectAccessible();
  await look(page, '10-conexion-sin-respuesta');
  await page.getByRole('button', { name: 'Reintentar tienda' }).click();
  await expect(page.getByText('1 cuenta')).toBeVisible();
  await expect(title(page, 'npm')).toBeVisible();
});
