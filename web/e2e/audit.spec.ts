import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, PASSWORD, test } from './fixtures';

test.beforeEach(async ({ nexus }) => {
  await nexus.signIn(
    await nexus.account({
      username: 'admin',
      role: 'superadmin',
      password: PASSWORD,
      secondFactor: 'app',
    }),
  );
});

const shown = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();

const yesterday = (hour: number, minute: number) => {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
};

const failedMail = {
  id: '0b0f7a52-0000-4000-8000-000000000001',
  user: { id: 'maxter', username: 'maxter' },
  recipient: 'maxter@example.com',
  kind: 'alert',
  subject: 'PRO · Ha fallado gasolinaradar-admin',
  status: 'failed',
  reason: 'quota',
  createdAt: yesterday(14, 2),
  sender: 'avisos@example.com',
  provider: 'resend',
  attempts: [
    { at: yesterday(14, 2), reason: 'quota' },
    { at: yesterday(19, 23), reason: 'quota' },
  ],
  preview: {
    title: 'Ha fallado gasolinaradar-admin',
    label: 'pro',
    rows: [
      { label: 'Versión', value: 'a41c9e2', monospace: true },
      { label: 'Etapa', value: 'Compilar' },
    ],
    log: [
      { text: 'npm run build', failed: false },
      { text: 'TS2339: property «price» does not exist', failed: true },
    ],
    hidesCode: false,
    button: 'Ver el fallo',
  },
  canRetry: true,
};

test('shows the mails that were sent and hides their codes', async ({ nexus, page }) => {
  const username = nexus.name('lucia');
  await nexus.account({ username: 'lucia' });
  await page.getByRole('link', { name: 'Auditoría' }).click();
  await expect(page.getByRole('heading', { name: 'Auditoría' })).toBeVisible();
  const user = page.getByRole('combobox', { name: 'Usuario' });
  await user.selectOption(username);
  await expect(page.getByRole('link', { name: '1 Todos' })).toHaveAttribute('aria-current', 'true');
  await nexus.expectAccessible();

  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Exportar' }).click(),
  ]);
  await expect(page.getByText('1 correo exportado')).toBeVisible();
  const content = await readFile(await file.path(), 'utf8');
  expect(content).toContain(`Ya tienes acceso a Nexus;${username};${username}@example.com`);

  await page.getByRole('link', { name: 'Ya tienes acceso a Nexus' }).click();
  await expect(
    page.getByRole('heading', { name: 'Ya tienes acceso a Nexus' }).first(),
  ).toBeVisible();
  await expect(page.getByText('Código oculto')).toBeVisible();
  await expect(page.getByText(await nexus.mailed(username))).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
  await nexus.expectAccessible();

  await page.goBack();
  await expect(user).toHaveValue(/.+/);
  await page.getByRole('link', { name: '0 Fallidos' }).click();
  await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await expect(user).toHaveValue('');
});

test('sends a failed alert again', async ({ nexus, page }) => {
  await page.route('**/api/admin/audit/mails?*', (route) =>
    route.fulfill({ json: { entries: [failedMail], totals: { sent: 0, queued: 0, failed: 1 } } }),
  );
  await page.route(`**/api/admin/audit/mails/${failedMail.id}`, (route) =>
    route.fulfill({ json: failedMail }),
  );
  await page.goto('/audit?status=failed');
  await expect(shown(page, 'Límite diario agotado')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: failedMail.subject }).click();
  await expect(page.getByRole('alert')).toContainText('Límite diario agotado');
  await nexus.expectAccessible();

  const again = { at: new Date().toISOString(), reason: 'credentials' };
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const retry = `**/api/admin/audit/mails/${failedMail.id}/retry`;
  await page.route(
    retry,
    async (route) => {
      await held;
      const attempts = [...failedMail.attempts, again];
      await route.fulfill({ json: { ...failedMail, reason: 'credentials', attempts } });
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('button', { name: 'Enviando' })).toBeDisabled();
  await nexus.expectAccessible();
  answer();
  await expect(page.getByRole('alert')).toContainText('Clave no válida');
  await expect(page.getByRole('link', { name: 'Revisar correo' })).toHaveAttribute(
    'href',
    '/integrations/mail',
  );
  await nexus.expectAccessible();

  await page.route(retry, (route) =>
    route.fulfill({
      json: {
        ...failedMail,
        status: 'sent',
        reason: null,
        canRetry: false,
        attempts: [...failedMail.attempts, again, { at: new Date().toISOString(), reason: null }],
      },
    }),
  );
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('Correo enviado')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('tells that there are no mails yet and what is missing', async ({ nexus, page }) => {
  await page.route('**/api/admin/mail', (route) => route.fulfill({ json: null }));
  await page.route('**/api/admin/audit/mails?*', (route) =>
    route.fulfill({ json: { entries: [], totals: { sent: 0, queued: 0, failed: 0 } } }),
  );
  await page.goto('/audit');
  await expect(page.getByText('Ningún correo todavía')).toBeVisible();
  await expect(page.getByText('Correo sin configurar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Exportar' })).toHaveCount(0);
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Configurar correo' }).click();
  await expect(page).toHaveURL('/integrations/mail');
});

test('shows what each user did', async ({ nexus, page }) => {
  const { id } = await nexus.account({ username: 'pablo', password: PASSWORD });
  await page.goto(`/users/${id}`);
  await page.getByRole('button', { name: 'Suspender' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Suspender' }).click();
  await expect(page.getByText(/suspendida/)).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Actividad' }).click();
  await expect(page).toHaveURL(`/audit/activity?user=${id}`);
  await expect(page.getByRole('combobox', { name: 'Usuario' })).toHaveValue(id);

  await page.getByRole('link', { name: 'Auditoría' }).click();
  await page.getByRole('link', { name: 'Actividad' }).click();
  await expect(page).toHaveURL('/audit/activity');
  const user = page.getByRole('combobox', { name: 'Usuario' });
  await user.focus();
  await user.selectOption(nexus.name('admin'));
  await expect(page.getByRole('link', { name: 'Ha entrado' })).toHaveCount(1);
  await expect(user).toBeFocused();
  await page.getByRole('combobox', { name: 'Área' }).selectOption('Usuarios');
  await expect(page.getByRole('link', { name: 'Ha entrado' })).toHaveCount(0);
  await nexus.expectAccessible();
  await page.getByRole('link', { name: `Usuario ${nexus.name('pablo')} suspendido` }).click();
  await expect(shown(page, 'Málaga')).toBeVisible();
  await expect(shown(page, 'Correcto')).toBeVisible();
  await nexus.expectAccessible();
  await page.goBack();
  await expect(page.getByRole('combobox', { name: 'Área' })).toHaveValue('users');
});

test('reads the activity in parts and can start over after an error', async ({ nexus, page }) => {
  const actions = Array.from({ length: 3 }, (_, index) => ({
    id: `0b0f7a52-0000-4000-8000-00000000000${index}`,
    user: { id: 'maxter', username: 'maxter' },
    action: 'settings',
    area: 'configuration',
    summary: `Remitente cambiado ${index + 1}`,
    status: index === 1 ? 'failed' : 'succeeded',
    device: 'Mac, Chrome',
    place: null,
    createdAt: yesterday(20, index),
    change: { before: 'avisos@example.com', after: 'nexus@example.com' },
  }));
  const path = '**/api/admin/audit/activity?*';
  await page.route(path, (route) => {
    const more = new URL(route.request().url()).searchParams.has('before');
    return route.fulfill({
      json: { entries: more ? actions.slice(2) : actions.slice(0, 2), total: 3 },
    });
  });
  await page.route(path, (route) => route.fulfill({ status: 500, json: {} }), { times: 1 });
  await page.goto('/audit/activity');
  await expect(page.getByRole('heading', { name: 'No se ha podido cargar' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('2 de 3')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Ver más' }).click();
  const last = page.getByRole('link', { name: 'Remitente cambiado 3' });
  await expect(last).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver más' })).toHaveCount(0);

  await page.route('**/api/admin/audit/activity/*', (route) => route.fulfill({ json: actions[2] }));
  await last.click();
  await expect(page.getByRole('heading', { name: 'Cambio', exact: true })).toBeVisible();
  await expect(page.getByText('avisos@example.com')).toBeVisible();
  await nexus.expectAccessible();
});

test('loads the mails when Nexus answers again', async ({ nexus, page }) => {
  await page.route('**/api/admin/audit/mails?*', (route) => route.abort());
  await page.goto('/audit');
  await expect(page.getByText('Nexus no responde')).toBeVisible();
  await nexus.expectAccessible();
  await page.unroute('**/api/admin/audit/mails?*');
  await page.getByRole('button', { name: 'Reintentar' }).last().click();
  await expect(page.getByText('Actualizado', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Usuario' })).toBeVisible();
  await expect(page.getByText('Esta página no está guardada')).toHaveCount(0);
});
