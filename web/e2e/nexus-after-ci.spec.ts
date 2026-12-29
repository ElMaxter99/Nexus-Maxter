import type { Page } from '@playwright/test';
import { expect, PASSWORD, test } from './fixtures';
import {
  ago,
  ciJob,
  ciJobs,
  ciRun,
  deployment,
  NexusApi,
  nextVersion,
  official,
} from './nexus-api';
import { failure } from './setup-api';

const ROUTE = '/versions/awaited';
const running = {
  'GET /': official,
  'GET /versions/next': { ...nextVersion, ci: 'running' },
  'GET /ci': { current: ciRun('1', { jobs: ciJobs() }), others: [] },
};
const awaited = (changes: object = {}) => ({
  version: 'v1.1.0',
  commit: nextVersion.commit,
  deploy: true,
  status: 'waiting',
  reason: null,
  deploymentId: null,
  createdAt: new Date().toISOString(),
  ...changes,
});
const cardOf = (page: Page) => page.getByRole('region', { name: 'Programada' });
const checksOf = (page: Page) => page.locator('.checks-card > details > summary');

test.beforeEach(async ({ nexus, page }) => {
  await NexusApi.start(page, {});
  await nexus.signIn(
    await nexus.account({
      username: 'root',
      password: PASSWORD,
      secondFactor: 'app',
      role: 'superadmin',
    }),
  );
});

test('leaves a version to be created and deployed when the CI passes', async ({ nexus, page }) => {
  const api = await NexusApi.start(page, {
    ...running,
    [`POST ${ROUTE}`]: failure('unexpected', {}, 500),
  });
  await page.goto('/nexus/new');
  const button = page.getByRole('button', { name: 'Crear y desplegar al pasar la CI' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: '¿Crear y desplegar v1.1.0?' });
  await expect(dialog).toContainText('Al pasar la CI');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Programar' }).click();
  await expect(page.getByText('No se ha programado')).toBeVisible();

  api.answer(`POST ${ROUTE}`, () => {
    api.answer(`GET ${ROUTE}`, awaited());
    return { body: awaited() };
  });
  await button.click();
  await dialog.getByRole('button', { name: 'Programar' }).click();
  await expect(cardOf(page)).toContainText('v1.1.0 se crea y despliega al pasar la CI');
  await expect(cardOf(page)).toContainText('Programada a mano · Hoy');
  await expect(page.getByRole('radio', { name: 'Grande v2.0.0' })).toBeDisabled();
  await expect(button).toBeHidden();
  expect(api.requests.findLast(({ route }) => route === `POST ${ROUTE}`)?.body).toEqual({
    version: 'v1.1.0',
    commit: nextVersion.commit,
    deploy: true,
  });
  await nexus.expectAccessible();

  api.answer('GET /deployments/9', deployment(1));
  api.answer(`GET ${ROUTE}`, awaited({ status: 'created', deploymentId: '9' }));
  await expect(page).toHaveURL(/\/nexus\/deployments\/9/, { timeout: 15_000 });
});

test('can only create it, and call it off', async ({ page }) => {
  const api = await NexusApi.start(page, {
    ...running,
    [`POST ${ROUTE}`]: { ...awaited({ version: 'v2.0.0', deploy: false }) },
    [`DELETE ${ROUTE}`]: () => {
      api.answer(`GET ${ROUTE}`, () => ({ body: null }));
      return {};
    },
  });
  await page.goto('/nexus/new');
  await page.getByRole('radio', { name: 'Grande v2.0.0' }).check();
  await page.getByRole('button', { name: 'Solo crear al pasar la CI' }).click();
  await expect(cardOf(page)).toContainText('v2.0.0 se crea al pasar la CI');
  api.answer(`GET ${ROUTE}`, awaited({ version: 'v2.0.0', deploy: false }));
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Grande v2.0.0' })).toBeChecked();
  await cardOf(page).getByRole('button', { name: 'No crear' }).click();
  await expect(cardOf(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Solo crear al pasar la CI' })).toBeEnabled();
});

test('says why it was not created', async ({ nexus, page }) => {
  const jobs = [
    ciJob('api', 'succeeded', 16, 13),
    ciJob('Web 1', 'failed', 16, 10, { isRetryable: true }),
    ciJob('Safari 2', 'failed', 16, 10, { isRetryable: true }),
  ];
  const api = await NexusApi.start(page, {
    ...running,
    'GET /versions/next': { ...nextVersion, ci: 'failed' },
    'GET /ci': {
      current: ciRun('1', { status: 'failed', finishedAt: ago(1), jobs }),
      others: [],
    },
    [`GET ${ROUTE}`]: awaited({ status: 'failed', reason: 'ciFailed' }),
    [`DELETE ${ROUTE}`]: () => {
      api.answer(`GET ${ROUTE}`, () => ({ body: null }));
      return {};
    },
  });
  await page.goto('/nexus/new');
  await expect(page.getByRole('alert')).toHaveText('v1.1.0 no se ha creado: la CI ha fallado');
  await expect(checksOf(page)).toContainText('2 trabajos sin pasar');
  await expect(page.getByRole('list', { name: 'Trabajos' })).toBeVisible();
  await nexus.expectAccessible();

  api.answer('GET /versions/next', nextVersion);
  api.answer(`GET ${ROUTE}`, awaited({ status: 'failed', reason: 'moved' }));
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText('master ha cambiado. No se ha creado nada');
  await page.getByRole('button', { name: 'Volver a comprobar' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Solo crear' })).toBeEnabled();
});

test('is with the rest of what is programmed', async ({ nexus, page }) => {
  await NexusApi.start(page, { ...running, [`GET ${ROUTE}`]: awaited() });
  await page.goto('/nexus');
  const row = page.getByRole('listitem').filter({ hasText: 'Al pasar la CI' });
  await expect(row).toContainText('Crear y desplegar v1.1.0');
  await expect(page.getByText('Nada programado')).toBeHidden();
  await nexus.expectAccessible();
  await row.getByRole('link').click();
  await expect(page).toHaveURL('/nexus/new');
  await expect(cardOf(page)).toBeVisible();
});
