import type { BrowserContext, Locator, Page } from '@playwright/test';
import { test as base, expect, Nexus, PASSWORD } from './fixtures';

const HOME = '198.51.100.7';
const ELSEWHERE = '203.0.113.9';

const test = base.extend<{ openComputer: (address?: string) => Promise<Nexus> }>({
  openComputer: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (address = HOME) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      contexts.push(context);
      await context.setExtraHTTPHeaders({ 'x-test-address': address });
      const page = await context.newPage();
      await page.goto('/login');
      await expect(qr(page)).toBeVisible();
      return new Nexus(page, '');
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

async function enterOnPhone(nexus: Nexus) {
  await nexus.page.context().setExtraHTTPHeaders({ 'x-test-address': HOME });
  await nexus.signIn(await phoneAccount(nexus));
}

const phoneAccount = (nexus: Nexus) =>
  nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' });

const qr = (page: Page) => page.getByRole('img', { name: 'Código QR para entrar con el móvil' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name });

async function drawing(shown: Locator) {
  await expect(shown).toBeVisible();
  return shown.evaluate((svg) => ({
    size: (svg as SVGSVGElement).viewBox.baseVal.width,
    path: svg.querySelector('path')?.getAttribute('d') ?? '',
  }));
}

/** Replaces the camera with one that looks at the drawing given to `lookAt`. */
async function installCamera(phone: Page) {
  await phone.addInitScript(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    let seen: { size: number; path: string } | undefined;
    const draw = () => {
      context.fillStyle = '#d8d2cc';
      context.fillRect(0, 0, canvas.width, canvas.height);
      if (!seen) return;
      context.save();
      context.translate(640, 360);
      context.rotate(0.12);
      context.scale(400 / seen.size, 400 / seen.size);
      context.translate(-seen.size / 2, -seen.size / 2);
      context.fillStyle = '#2a2420';
      context.fill(new Path2D(seen.path));
      context.restore();
    };
    draw();
    setInterval(draw, 50);
    Object.assign(window, {
      lookAt: (drawing: typeof seen) => {
        seen = drawing;
      },
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => canvas.captureStream(20) },
    });
  });
}

const lookAt = (phone: Page, seen: Awaited<ReturnType<typeof drawing>>) =>
  phone.evaluate((value) => {
    (window as unknown as { lookAt: (drawing: unknown) => void }).lookAt(value);
  }, seen);

/** Follows the link of the QR, as the camera app of the phone does. */
async function openLink(phone: Page, computer: Page) {
  const scanning = computer.waitForResponse('**/api/auth/phone');
  await computer.reload();
  const { code } = await (await scanning).json();
  await expect(qr(computer)).toBeVisible();
  await phone.goto('about:blank');
  await phone.goto(`/approve#${code}`);
}

test('lets a computer in by scanning its QR', async ({ nexus, openComputer, page }) => {
  const computer = await openComputer();
  await expect(computer.page.getByText(/Caduca en [12]:\d\d/)).toBeVisible();
  await computer.expectAccessible();

  await installCamera(page);
  await enterOnPhone(nexus);
  await page.goto('/account');
  const scan = page.getByRole('link', { name: /Entrar en un ordenador/ });
  await expect(heading(page, 'Sesiones')).toBeVisible();
  if (await scan.isVisible()) {
    await nexus.expectAccessible();
    await scan.click();
  } else await page.goto('/account/scan');
  await expect(heading(page, 'Entrar en un ordenador')).toBeVisible();
  await expect(page.locator('.scan-line')).toBeVisible();
  await nexus.expectAccessible();

  await page.evaluate(() => Object.assign(window, { stillHere: true }));
  await lookAt(page, await drawing(qr(computer.page)));
  await expect(heading(page, /^¿Entrar en .+\?$/)).toBeVisible();
  await expect(page.getByText('La de este móvil')).toBeVisible();
  await expect(page.getByText('Málaga')).toBeVisible();
  await nexus.expectAccessible();
  await expect(computer.page.getByText('Aprueba en tu móvil')).toBeVisible();
  await computer.expectAccessible();

  await button(page, 'Aprobar').click();
  await expect(heading(page, /^Ya has entrado en /)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Listo' })).toBeFocused();
  await nexus.expectAccessible();
  await expect(computer.page).toHaveURL(/\/projects$/);

  await page.getByRole('link', { name: 'Ver sesiones' }).click();
  await expect(page.getByRole('button', { name: /^Cerrar .+, / })).toHaveCount(1);
});

test('tells apart the QR of another site', async ({ nexus, page }) => {
  await installCamera(page);
  await enterOnPhone(nexus);
  await page.goto('/account/app');
  const seen = await drawing(page.getByRole('img', { name: 'Código QR' }));
  await page.goto('/account/scan');
  await lookAt(page, seen);
  await expect(page.getByText('Este QR no es de Nexus')).toBeVisible();
  await nexus.expectAccessible();
});

test('asks for the number of a computer in another network', async ({
  nexus,
  openComputer,
  page,
}) => {
  const computer = await openComputer(ELSEWHERE);
  await enterOnPhone(nexus);
  const number = page.getByLabel('Número del ordenador');
  const shown = computer.page.locator('.phone-number');

  await openLink(page, computer.page);
  await expect(page.getByText('Otra', { exact: true })).toBeVisible();
  await expect(button(page, 'Aprobar')).toBeDisabled();
  await nexus.expectAccessible();
  await expect(computer.page.getByText('Escríbelo en tu móvil')).toBeVisible();
  await computer.expectAccessible();
  await number.fill((await shown.innerText()) === '10' ? '11' : '10');
  await button(page, 'Aprobar').click();
  await expect(heading(page, 'El número no coincide')).toBeVisible();
  await nexus.expectAccessible();
  await expect(computer.page.getByText('El número no coincide')).toBeVisible();
  await computer.expectAccessible();
  await button(computer.page, 'Otro QR').click();
  await expect(qr(computer.page)).toBeVisible();
  await expect(heading(computer.page, 'Entrar con el móvil')).toBeFocused();

  await openLink(page, computer.page);
  await expect(shown).toBeVisible();
  await number.fill(await shown.innerText());
  await page.keyboard.press('Enter');
  await expect(heading(page, /^Ya has entrado en /)).toBeVisible();
  await expect(computer.page).toHaveURL(/\/projects$/);
});

test('refuses a computer from the phone, or gives up from the computer', async ({
  nexus,
  openComputer,
  page,
}) => {
  const computer = await openComputer();
  await enterOnPhone(nexus);
  await openLink(page, computer.page);
  await button(page, 'No soy yo').click();
  await expect(heading(page, 'Entrada rechazada')).toBeVisible();
  await nexus.expectAccessible();
  await expect(computer.page.getByText('Entrada rechazada')).toBeVisible();
  await computer.expectAccessible();

  await openLink(page, computer.page);
  await button(computer.page, 'Cancelar').click();
  await expect(qr(computer.page)).toBeVisible();
  await button(page, 'Aprobar').click();
  await expect(heading(page, 'Este QR ha caducado')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Escanear otra vez' }).click();
  await expect(page).toHaveURL(/\/account\/scan$/);
});

test('signs in on the phone before approving', async ({ nexus, openComputer, page }) => {
  const computer = await openComputer();
  await page.context().setExtraHTTPHeaders({ 'x-test-address': HOME });
  const { username, secret } = await phoneAccount(nexus);
  await openLink(page, computer.page);
  await expect(page.getByText('Entra para aprobar el ordenador')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Usuario o correo').fill(username);
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await button(page, 'Entrar').click();
  await page.getByRole('textbox', { name: 'Código' }).fill(await nexus.authenticator(secret));
  await button(page, 'Entrar').click();
  await expect(heading(page, /^¿Entrar en .+\?$/)).toBeVisible();

  await page.route(
    '**/api/account/phone-access/approve',
    (route) => route.fulfill({ status: 403, json: { code: 'confirmationRequired' } }),
    { times: 1 },
  );
  await button(page, 'Aprobar').click();
  const asking = page.getByRole('dialog', { name: 'Confirma que eres tú' });
  await expect(asking).toBeVisible();
  await asking.getByRole('button', { name: 'Cancelar' }).click();
  await expect(button(page, 'Aprobar')).toBeEnabled();

  await page.route('**/api/account/phone-access/approve', (route) => route.abort(), { times: 1 });
  await button(page, 'Aprobar').click();
  await expect(page.getByText('Sin conexión con Nexus')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Aprobar').click();
  await expect(computer.page).toHaveURL(/\/projects$/);
});

test('offers another QR when it expires or the server does not answer', async ({
  openComputer,
}) => {
  const computer = await openComputer();
  const { page } = computer;
  await page.route(
    '**/api/auth/phone/status',
    (route) => route.fulfill({ status: 410, json: { code: 'accessRequestExpired' } }),
    { times: 1 },
  );
  await expect(page.getByText('QR caducado')).toBeVisible();
  await computer.expectAccessible();

  await page.route('**/api/auth/phone', (route) => route.abort(), { times: 1 });
  await button(page, 'Otro QR').click();
  await expect(page.getByText('Sin conexión con Nexus')).toBeVisible();
  await computer.expectAccessible();

  const limited = { code: 'tooManyAttempts', retryAfterSeconds: 90 };
  await page.route('**/api/auth/phone', (route) => route.fulfill({ status: 429, json: limited }), {
    times: 1,
  });
  await button(page, 'Reintentar').click();
  await expect(page.getByText(/Demasiados intentos\. Espera 1:\d\d/)).toBeVisible();
  await expect(button(page, 'Reintentar')).toBeDisabled();
});

test('explains that the camera is not allowed', async ({ nexus, page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: () => Promise.reject(new DOMException('No', 'NotAllowedError')),
      },
    });
  });
  await enterOnPhone(nexus);
  await page.goto('/account/scan');
  await expect(heading(page, 'Sin permiso para usar la cámara')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Reintentar').click();
  await expect(heading(page, 'Sin permiso para usar la cámara')).toBeVisible();
});
