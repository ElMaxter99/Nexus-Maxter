import type { Page } from '@playwright/test';
import manifest from '../../package.json' with { type: 'json' };
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const request = (page: Page) => page.getByRole('dialog', { name: 'Hay que actualizar Nexus' });
const updating = (page: Page) => page.getByRole('dialog', { name: 'Actualizando Nexus' });
const updated = (page: Page) => page.getByText('Actualizado. Vuelve a intentarlo');

/** The page believes that it is an older version, and Nexus itself is what refuses it. */
async function openOld(nexus: Nexus, page: Page) {
  await page.route(/\.js(\?|$)/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll(manifest.version, '0.0.1');
    await route.fulfill({ response, body });
  });
  const account = await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' });
  await nexus.signIn(account);
}

test('asks before losing what is written, and then updates', async ({ nexus, page }) => {
  await openOld(nexus, page);
  await page.goto('/projects/new');
  const name = page.getByLabel('Nombre');
  await name.fill('Tienda');
  const create = page.getByRole('button', { name: 'Crear', exact: false }).last();
  await create.click();
  await expect(request(page)).toBeVisible();
  await nexus.expectAccessible();

  await request(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(request(page)).toBeHidden();
  await expect(name).toHaveValue('Tienda');
  await expect(create).toBeEnabled();

  await create.click();
  await page.unroute(/\.js(\?|$)/);
  await request(page).getByRole('button', { name: 'Actualizar' }).click();
  await expect(updating(page)).toBeVisible();
  await expect(updated(page)).toBeVisible();
  await expect(page).toHaveURL(/\/projects\/new$/);

  await name.fill('Tienda');
  await create.click();
  await expect(page.getByRole('heading', { name: 'Tienda' })).toBeVisible();
});

test('updates by itself when nothing is written', async ({ nexus, page }) => {
  await openOld(nexus, page);
  await page.goto('/settings/alerts');
  await page.unroute(/\.js(\?|$)/);
  await page.getByRole('switch').first().click();
  await expect(updating(page)).toBeVisible();
  await expect(updated(page)).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/alerts$/);
});
