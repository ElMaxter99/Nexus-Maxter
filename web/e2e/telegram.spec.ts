import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const enter = async (nexus: Nexus, role: 'user' | 'superadmin' = 'user') => {
  const account = await nexus.account({
    username: 'ana',
    role,
    password: PASSWORD,
    secondFactor: 'app',
  });
  await nexus.signIn(account);
  return account;
};
const button = (page: Page, name: string) => page.locator('button:visible', { hasText: name });
const telegram = (page: Page) => page.getByRole('link', { name: /^Telegram/ });

const chat = {
  id: Math.floor(Math.random() * 1e12),
  type: 'private',
  username: 'ana_tg',
};
const write = (page: Page, data: object) => page.request.post('/test/telegram', { data });

async function connect(page: Page) {
  const open = page.getByRole('link', { name: 'Abrir Telegram' });
  await expect(open).toBeVisible();
  const code = new URL((await open.getAttribute('href')) ?? '').searchParams.get('start');
  await write(page, { message: { chat, text: `/start ${code}` } });
  await expect(page.getByText('Telegram conectado')).toBeVisible();
}

test('connects an account and chooses its alerts', async ({ nexus, page }) => {
  const { id } = await enter(nexus);
  const project = await (await page.request.post(`/test/shop/${id}`)).text();

  await page.goto(`/projects/${project}/settings`);
  await expect(page.getByText('Avisos en Telegram')).toBeVisible();
  await nexus.expectAccessible();

  await page.goto('/settings/alerts');
  await expect(page.getByRole('switch', { name: 'Fallos en PRE por correo' })).toBeVisible();
  await expect(page.getByRole('switch', { name: /por Telegram/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Conectar Telegram' })).toBeVisible();
  await nexus.expectAccessible();
  await page.goto('/settings/connections');
  await expect(telegram(page)).toContainText('Sin conectar');
  await telegram(page).click();
  await expect(page.getByText(/Caduca en (10:00|9:5\d)/)).toBeVisible();
  await nexus.expectAccessible();
  await connect(page);
  await expect(page.getByText('@ana_tg')).toBeVisible();
  await nexus.expectAccessible();

  const all = page.getByRole('switch', { name: 'Avisos en Telegram' });
  const one = page.getByRole('switch').nth(1);
  await one.click();
  await expect(one).not.toBeChecked();
  const paused = page.waitForResponse('**/api/telegram');
  await all.click();
  await paused;
  await expect(page.getByText('En pausa')).toBeVisible();
  await expect(one).toBeDisabled();
  await nexus.expectAccessible();
  await page.reload();
  await expect(all).not.toBeChecked();
  await all.click();
  await expect(page.getByText('Conectado', { exact: true })).toBeVisible();

  await page.goto('/settings/alerts');
  await expect(telegram(page)).toContainText('@ana_tg');
  const pre = page.getByRole('switch', { name: 'Fallos en PRE por Telegram' });
  await expect(pre).not.toBeChecked();
  const saved = page.waitForResponse('**/api/telegram/alerts');
  await pre.click();
  expect((await saved).ok()).toBe(true);
  await nexus.expectAccessible();
  await button(page, 'Enviar prueba').click();
  await expect(page.getByText('Prueba enviada')).toBeVisible();
  await page.reload();
  await expect(pre).toBeChecked();

  await page.goto(`/projects/${project}/settings`);
  await expect(all).not.toBeChecked();
  await all.click();
  await nexus.expectAccessible();
  await button(page, 'Guardar').click();
  await expect(page.getByText('Proyecto guardado')).toBeVisible();
  await page.goto('/connections/telegram');
  await expect(one).toBeChecked();

  await button(page, 'Desconectar').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Los avisos seguirán llegando por correo.');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Desconectar' }).click();
  await expect(page.getByText('Telegram desconectado')).toBeVisible();
  await expect(telegram(page)).toContainText('Sin conectar');
});

test('says when the chat is lost and connects it again', async ({ nexus, page }) => {
  await enter(nexus);
  await page.goto('/connections/telegram/connect');
  await connect(page);
  await write(page, { my_chat_member: { chat, new_chat_member: { status: 'kicked' } } });
  await page.reload();
  await expect(page.getByText('Sin acceso')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Volver a conectar' }).click();
  await connect(page);
  await expect(page.getByText('Conectado', { exact: true })).toBeVisible();
});

test('offers another link when it expires or fails', async ({ nexus, page }) => {
  await enter(nexus);
  await page.route('**/api/telegram/link', (route) => route.fulfill({ status: 500, json: {} }), {
    times: 1,
  });
  await page.goto('/connections/telegram/connect');
  await expect(page.getByRole('alert')).toBeVisible();
  await nexus.expectAccessible();
  await page.route(
    '**/api/telegram/link',
    (route) => route.fulfill({ json: { url: 'https://t.me/demo?start=x', secondsLeft: 1 } }),
    { times: 1 },
  );
  await button(page, 'Reintentar').click();
  await expect(page.getByText('El enlace ha caducado')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Crear otro enlace').click();
  await expect(page.getByRole('link', { name: 'Abrir Telegram' })).toBeVisible();
});

test('hides Telegram while there is no bot', async ({ nexus, page }) => {
  await enter(nexus);
  await page.route('**/api/telegram', (route) =>
    route.fulfill({ json: { bot: null, account: null, projects: [] } }),
  );
  await page.goto('/settings/connections');
  await expect(page.getByRole('link', { name: /npm/ })).toBeVisible();
  await expect(telegram(page)).toHaveCount(0);
});

test('configures the bot', async ({ nexus, page }) => {
  await enter(nexus, 'superadmin');
  const path = '**/api/admin/integrations/telegram';
  await page.route(path, (route) => route.fulfill({ json: null }));
  await page.route('**/api/admin/integrations', (route) => route.fulfill({ json: [] }), {
    times: 1,
  });
  await page.getByRole('link', { name: 'Integraciones' }).click();
  await expect(telegram(page)).toContainText('Bot de avisos');
  await expect(telegram(page)).toContainText('Pendiente');
  await telegram(page).click();
  await expect(page.getByRole('link', { name: 'Abrir BotFather' })).toBeVisible();
  await expect(button(page, 'Comprobar')).toBeDisabled();
  await nexus.expectAccessible();
  await page.unroute(path);

  const token = page.getByLabel('Token del bot', { exact: true });
  await token.fill('700000:rechazado-rechazado');
  await button(page, 'Comprobar').click();
  await expect(page.getByText('Telegram no acepta este token')).toBeVisible();
  await expect(button(page, 'Guardar')).toBeDisabled();
  await nexus.expectAccessible();
  await token.fill('700000:valido-valido-valido');
  await button(page, 'Comprobar').click();
  await expect(page.getByText('@nexus_demo_bot responde')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Guardar').click();
  await expect(page.getByText('Telegram guardado')).toBeVisible();
  await expect(telegram(page)).toContainText('@nexus_demo_bot');
  await nexus.expectAccessible();

  await telegram(page).click();
  await page.getByRole('link', { name: /Token/ }).click();
  await expect(page.getByText('Cuentas conectadas')).toBeVisible();
  await nexus.expectAccessible();
  await page.route(path, (route) => route.fulfill({ status: 204 }), { times: 1 });
  await button(page, 'Quitar bot').click();
  await expect(page.getByRole('dialog')).toContainText('¿Quitar el bot?');
  await nexus.expectAccessible();
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar bot' }).click();
  await expect(page.getByText('Bot quitado')).toBeVisible();
});
