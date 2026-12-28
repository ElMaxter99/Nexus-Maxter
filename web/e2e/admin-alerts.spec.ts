import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const enter = async (nexus: Nexus, username = 'root', role: 'user' | 'superadmin' = 'superadmin') =>
  nexus.signIn(await nexus.account({ username, role, password: PASSWORD, secondFactor: 'app' }));
const failure = (page: Page) => page.getByRole('switch', { name: 'Fallo al desplegar por correo' });

test('a superadmin chooses their own alerts', async ({ nexus, page }) => {
  await enter(nexus);
  await page.goto('/settings');
  await page.getByRole('link', { name: /^Avisos/ }).click();
  await expect(page.getByRole('switch', { name: /por correo/ })).toHaveCount(6);
  await expect(page.getByText('Fallos en PRE')).toHaveCount(0);
  await nexus.expectAccessible();
  const saved = page.waitForResponse('**/api/alerts');
  await failure(page).click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(failure(page)).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Sin acceso por correo' })).toBeChecked();
});

test('says when a choice is not saved', async ({ nexus, page }) => {
  await enter(nexus);
  await page.goto('/settings/alerts');
  await expect(failure(page)).toBeChecked();
  await page.route('**/api/alerts', (route) => route.fulfill({ status: 500, json: {} }));
  await failure(page).click();
  await expect(page.getByText('No se ha podido guardar')).toBeVisible();
  await expect(failure(page)).toBeChecked();
});

test('a superadmin connects Telegram from the alerts', async ({ nexus, page }) => {
  await enter(nexus);
  await page.goto('/settings/alerts');
  await page.getByRole('link', { name: 'Conectar Telegram' }).click();
  const open = page.getByRole('link', { name: 'Abrir Telegram' });
  await expect(open).toBeVisible();
  const code = new URL((await open.getAttribute('href')) ?? '').searchParams.get('start');
  const chat = { id: Math.floor(Math.random() * 1e12), type: 'private', username: 'root_tg' };
  await page.request.post('/test/telegram', {
    data: { message: { chat, text: `/start ${code}` } },
  });
  await expect(page.getByText('Telegram conectado')).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/alerts\/telegram$/);
  await expect(page.getByText('@root_tg')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Avisos en Telegram' })).toBeChecked();
  await nexus.expectAccessible();

  await page.getByRole('link', { name: /^Volver/ }).click();
  await expect(page.getByRole('switch', { name: /por Telegram/ })).toHaveCount(6);
  await nexus.expectAccessible();
  await page.getByRole('link', { name: /^Telegram/ }).click();
  await page.getByRole('button', { name: 'Desconectar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Desconectar' }).click();
  await expect(page.getByText('Telegram desconectado')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Conectar Telegram' })).toBeVisible();
  await expect(page.getByRole('switch', { name: /por Telegram/ })).toHaveCount(0);
});

test('an alert of a superadmin opens their page, not that of another account', async ({
  nexus,
  page,
}) => {
  await enter(nexus);
  await page.goto('/superadmin/settings/account');
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(page.getByText('Sesiones', { exact: true })).toBeVisible();
});
