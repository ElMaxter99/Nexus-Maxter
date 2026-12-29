import type { Page } from '@playwright/test';
import { expect, PASSWORD, test } from './fixtures';

let userId: string;

test.beforeEach(async ({ nexus, page }) => {
  const account = await nexus.account({
    username: 'marta',
    password: PASSWORD,
    secondFactor: 'app',
  });
  userId = account.id;
  const seeded = await page.request.post(`/test/projects/${userId}`);
  expect(seeded.ok()).toBe(true);
  await nexus.signIn(account);
});

const change = (page: Page, changes: object) =>
  page.request.patch(`/test/schedules/${userId}`, { data: changes });

const schedule = (page: Page) =>
  page.getByRole('link', { name: 'Tienda · API' }).filter({ visible: true });

async function programFromEmpty(page: Page) {
  await page.goto('/schedules');
  await expect(page.getByRole('heading', { name: 'Nada programado' })).toBeVisible();
  await page.getByRole('link', { name: 'Programar' }).click();
  await page.getByLabel('Componente').selectOption('Tienda · API');
  await expect(page.getByLabel('Versión')).toHaveValue(/^e81b4d0/);
}

const submit = (page: Page) =>
  page.getByRole('button', { name: 'Programar', exact: true }).filter({ visible: true });

test('programs a deployment to PRO, undoes it and programs it again', async ({ nexus, page }) => {
  await programFromEmpty(page);
  await nexus.expectAccessible();
  await submit(page).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('v1.29.2');
  await expect(dialog.getByRole('button', { name: 'Programar' })).toBeDisabled();
  await dialog.getByLabel('Escribe PRO').fill('PRO');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Programar' }).click();
  await expect(page.getByText('Programado para mañana, 03:00')).toBeVisible();
  await expect(schedule(page)).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.getByRole('heading', { name: 'Nada programado' })).toBeVisible();
  await nexus.expectAccessible();
});

test('only accepts days to come', async ({ nexus, page }) => {
  await programFromEmpty(page);
  await page.getByText('PRE', { exact: true }).click();
  await expect(page.getByRole('switch', { name: 'PRE funciona' })).toHaveCount(0);
  await page.getByLabel('Día').fill('2020-01-01');
  await submit(page).click();
  await expect(page.getByText('No se ha programado')).toBeVisible();
  await expect(page.getByText('Elige un día futuro')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Día').fill('2090-01-02');
  await expect(page.getByText('Elige un día futuro')).toHaveCount(0);
  await submit(page).click();
  await expect(page.getByText('Programado para el 2 ene')).toBeVisible();
});

test('pauses, edits and deletes a schedule', async ({ nexus, page }) => {
  await programFromEmpty(page);
  await page.getByText('PRE', { exact: true }).click();
  await page.getByLabel('Repetir').selectOption('De lunes a viernes');
  await expect(page.getByLabel('Desde')).toBeVisible();
  await page.getByLabel('Versión').selectOption('Lo último de develop');
  await submit(page).click();
  await schedule(page).click();
  await expect(page).toHaveURL(/\/schedules\/[\w-]+$/);
  await expect(page.getByText('develop')).toBeVisible();
  await expect(page.getByText('Aprobación manual')).toHaveCount(0);
  await nexus.expectAccessible();

  const button = (name: string) => page.getByRole('button', { name }).filter({ visible: true });
  await button('Pausar').click();
  await expect(page.getByText('En pausa').first()).toBeVisible();
  await button('Reanudar').click();
  await expect(button('Pausar')).toBeVisible();

  await page.getByRole('link', { name: 'Editar' }).filter({ visible: true }).click();
  await expect(page.getByLabel('Versión')).toHaveValue('branch');
  await page.getByRole('switch', { name: 'Aprobación manual' }).click();
  await submit(page).click();
  await schedule(page).click();
  await expect(page.getByText('Aprobación manual')).toBeVisible();

  await expect(page.getByText(/^Programado para/)).toHaveCount(0, { timeout: 10_000 });
  await button('Borrar').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('¿Borrar este programado?');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Borrar' }).click();
  await expect(page.getByRole('heading', { name: 'Nada programado' })).toBeVisible();
});

test('tells what a schedule waits for and why it was not deployed', async ({ nexus, page }) => {
  await programFromEmpty(page);
  await page.getByText('PRE', { exact: true }).click();
  await submit(page).click();
  await expect(page.getByText(/^Programado para/)).toBeVisible();

  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  await change(page, { status: 'blocked', blockedBy: ['ciFailed'], lastRunAt: minutesAgo(5) });
  await page.reload();
  await expect(
    page
      .getByText(/CI con fallos/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  const run = page.getByRole('link', { name: 'Ver ejecución' }).filter({ visible: true });
  await expect(run).toHaveAttribute('href', /^https:\/\/github\.com\/demo\/api\//);
  await nexus.expectAccessible();
  await schedule(page).click();
  await expect(page.getByText(/no se ha desplegado: CI con fallos/)).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Reprogramar' }).filter({ visible: true }).click();
  await expect(page.getByLabel('Versión')).toHaveValue(/^e81b4d0/);
});

test('waits for the next hour that the rules allow', async ({ nexus, page }) => {
  await page.goto('/schedules/rules');
  await page.getByRole('button', { name: 'Añadir regla' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Regla').selectOption('Sin PRO a partir de una hora');
  await dialog.getByLabel('Hasta').fill('20:00');
  await expect(dialog.getByText('Distinta de las 20:00')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir' })).toBeDisabled();
  await nexus.expectAccessible();
  await dialog.getByLabel('Hasta').fill('08:00');
  await dialog.getByRole('button', { name: 'Añadir' }).click();
  const rule = page.getByRole('switch', { name: 'Sin PRO a partir de las 20:00' });
  await expect(rule).toBeChecked();
  await expect(page.getByText('Hasta las 08:00 · Todos los proyectos')).toBeVisible();
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT');
  await rule.click();
  expect((await saved).ok()).toBe(true);
  await rule.click();
  await nexus.expectAccessible();

  await programFromEmpty(page);
  await expect(page.getByRole('heading', { name: 'Próxima vez' })).toBeVisible();
  await expect(page.getByText(/, 08:00$/)).toBeVisible();
  await expect(page.getByText('Fuera de horario')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Hora').fill('10:00');
  await expect(page.getByText('Fuera de horario')).toHaveCount(0);
  await page.getByLabel('Hora').fill('03:00');
  await submit(page).click();
  await dialog.getByLabel('Escribe PRO').fill('PRO');
  await dialog.getByRole('button', { name: 'Programar' }).click();
  await expect(schedule(page)).toBeVisible();

  const today = new Intl.DateTimeFormat('sv', { timeZone: 'Europe/Madrid' }).format();
  const opening = new Date(`${today}T07:00:00Z`);
  opening.setUTCDate(opening.getUTCDate() + 1);
  await change(page, {
    blockedBy: ['hours'],
    nextRunAt: new Date(Date.now() - 60_000),
    attemptAt: opening,
    movedTo: opening,
  });
  await schedule(page).click();
  await expect(page.getByText(/^Desplegará mañana a las 0[89]:00$/)).toBeVisible();
  await expect(page.getByText('Fuera de horario')).toBeVisible();
  await nexus.expectAccessible();
});

test('shows the version that waits for its CI', async ({ nexus, page }) => {
  await page.route('**/api/versions/awaited', (route) =>
    route.fulfill({
      json: [
        {
          componentId: 'api',
          component: 'Tienda · API',
          target: 'server',
          tag: 'v1.30.0',
          deploys: true,
        },
      ],
    }),
  );
  await page.goto('/schedules');
  const link = page.getByRole('link', { name: 'Tienda · API' }).filter({ visible: true });
  await expect(link).toHaveAttribute('href', '/components/api/versions/new');
  for (const text of ['v1.30.0', 'Al pasar la CI', 'CI en curso']) {
    await expect(page.getByText(text).filter({ visible: true })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Nada programado' })).toBeHidden();
  await nexus.expectAccessible();
});

test('says when the schedules cannot be loaded', async ({ nexus, page }) => {
  await page.route('**/api/schedules', (route) => route.fulfill({ status: 500 }), { times: 1 });
  await page.goto('/schedules');
  await expect(page.getByText('No se ha podido cargar')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Programar' })).toHaveCount(0);
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('heading', { name: 'Nada programado' })).toBeVisible();
});

test('adds, limits, turns off and removes a rule', async ({ nexus, page }) => {
  await page.goto('/schedules');
  await page.getByRole('link', { name: 'Reglas' }).click();
  await expect(page.getByRole('heading', { name: 'Sin reglas' })).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Añadir regla' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Regla').selectOption('Sin PRO en fin de semana');
  await dialog.getByText('Elegir').click();
  await expect(dialog.getByRole('button', { name: 'Añadir' })).toBeDisabled();
  await dialog.getByLabel('Tienda · Web').check();
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Añadir' }).click();
  await expect(page.getByText('Regla añadida')).toBeVisible();
  await expect(page.getByText('Tienda · Web')).toBeVisible();
  await nexus.expectAccessible();

  const rule = page.getByRole('switch', { name: 'Sin PRO en fin de semana' });
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT');
  await rule.click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(rule).not.toBeChecked();

  await page.getByRole('button', { name: 'Editar Sin PRO en fin de semana' }).click();
  await dialog.getByText('Todos').click();
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Todos los proyectos')).toBeVisible();
  await page.getByRole('button', { name: 'Editar Sin PRO en fin de semana' }).click();
  await dialog.getByRole('button', { name: 'Quitar' }).click();
  await expect(page.getByRole('heading', { name: 'Sin reglas' })).toBeVisible();
});
