import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

test.use({ serviceWorkers: 'allow' });
test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'Only in Chromium can the requests of the worker be changed',
);

const view = (page: Page) => page.getByRole('dialog', { name: 'Actualizando Nexus' });
const projects = (page: Page) => page.getByRole('heading', { name: 'Proyectos', level: 1 });

async function open(nexus: Nexus, page: Page) {
  const account = await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' });
  await nexus.signIn(account);
  await page.goto('/projects');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(projects(page)).toBeVisible();
}

async function release(page: Page, changes: object = {}) {
  await page.context().route('**/ngsw.json*', async (route) => {
    const response = await route.fetch();
    const manifest = await response.json();
    const hashTable = { ...manifest.hashTable, ...changes };
    await route.fulfill({ response, json: { ...manifest, hashTable, appData: { next: true } } });
  });
}

function countLoads(page: Page) {
  let loads = 0;
  page.on('load', () => loads++);
  return () => loads;
}

test('updates by itself, and only once, on opening an old copy', async ({ nexus, page }) => {
  await open(nexus, page);
  await release(page);
  const loads = countLoads(page);
  await page.goto('/projects');
  await expect(view(page)).toBeVisible();
  await expect.poll(loads).toBe(2);
  await expect(projects(page)).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(view(page)).toBeHidden();
  expect(loads()).toBe(2);
});

test('waits until what is being written is left', async ({ nexus, page }) => {
  await page.clock.install();
  await open(nexus, page);
  await page.goto('/projects/new');
  await page.getByLabel('Nombre').fill('Tienda');
  await release(page);
  const loads = countLoads(page);
  const answered = new Promise((resolve) => {
    page.context().on('requestfinished', (request) => {
      if (request.url().includes('ngsw.json')) resolve(true);
    });
  });
  await page.clock.fastForward('02:00');
  await answered;
  await page.waitForTimeout(1_500);
  await expect(view(page)).toBeHidden();
  await expect(page.getByLabel('Nombre')).toHaveValue('Tienda');
  await page.locator('a[href="/projects"]:visible').first().click();
  await expect(view(page)).toBeVisible();
  await expect.poll(loads).toBe(1);
  await expect(projects(page)).toBeVisible();
});

test('goes on with the same version when the new one does not arrive', async ({ nexus, page }) => {
  await open(nexus, page);
  await release(page, { '/logo.svg': '0'.repeat(40) });
  let arrive = () => {};
  const held = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.context().route('**/logo.svg*', async (route) => {
    await held;
    await route.continue();
  });
  const loads = countLoads(page);
  await page.goto('/projects');
  await expect(view(page)).toBeVisible();
  await nexus.expectAccessible();
  arrive();
  await expect(view(page)).toBeHidden();
  await expect(projects(page)).toBeVisible();
  expect(loads()).toBe(1);
});

test('updates as soon as a new Nexus answers', async ({ nexus, page }) => {
  await page.clock.install();
  await open(nexus, page);
  await page.clock.fastForward('00:15');
  await release(page);
  await page.context().route('**/api/**', async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers(), 'x-nexus-version': 'v99.0.0' };
    await route.fulfill({ response, headers });
  });
  const loads = countLoads(page);
  await page.getByRole('link', { name: 'Librerías' }).click();
  await expect(view(page)).toBeVisible();
  await expect.poll(loads).toBe(1);
  await expect(page.getByRole('heading', { name: 'Librerías', level: 1 })).toBeVisible();
});
