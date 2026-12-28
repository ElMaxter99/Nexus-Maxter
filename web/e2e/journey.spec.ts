import type { Page } from '@playwright/test';
import { SIMULATOR_ORIGIN } from '../playwright.config';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

test.use({ baseURL: SIMULATOR_ORIGIN });
test.describe.configure({ timeout: 90_000 });

const RUN = { timeout: 15_000 };
const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { name, level: 1 });
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name }).filter({ visible: true });
const link = (page: Page, name: string | RegExp) =>
  page.getByRole('link', { name }).filter({ visible: true });
const environment = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

async function setPassword(page: Page) {
  await page.getByLabel('Contraseña nueva', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Repetir contraseña', { exact: true }).fill(PASSWORD);
  await button(page, 'Siguiente').click();
}

async function openInvitation(nexus: Nexus, page: Page, username: string) {
  await page.goto(`/code?user=${username}`);
  await page.getByLabel('Código').fill(await nexus.mailed(username));
  await setPassword(page);
}

async function authorize(page: Page, provider: 'GitHub' | 'Vercel', shop: string) {
  await link(page, `Conectar ${provider}`).click();
  await button(page, `Continuar con ${provider}`).click();
  await page.waitForURL(/^https:\/\/(github|vercel)\.com\//);
  const state = new URL(page.url()).searchParams.get('state');
  await page.goto(`/connect/${provider.toLowerCase()}?code=valido-${shop}&state=${state}`);
  await expect(page.getByText(`${provider} conectado`)).toBeVisible();
}

async function look(page: Page, name: string) {
  const directory = process.env['SCREENSHOTS'];
  if (!directory) return;
  const device = (page.viewportSize()?.width ?? 0) < 768 ? 'movil' : 'escritorio';
  await page.screenshot({ path: `${directory}/${name}-${device}.png`, fullPage: true });
}

async function confirmPro(page: Page, action: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Escribe PRO').fill('PRO');
  await dialog.getByRole('button', { name: action }).click();
}

/** A user with everything connected and a project with a component of each kind. */
async function openShop(nexus: Nexus, page: Page, { previews = true } = {}) {
  const shop = nexus.name('huerta');
  if (previews) await page.request.post(`/test/shops/${shop}/previews`);
  const account = await nexus.account({
    username: 'ana',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await nexus.signIn(account);
  await page.route(/^https:\/\/(github|vercel)\.com\//, (route) => route.fulfill({ body: '' }));
  await page.goto('/connections');
  await authorize(page, 'GitHub', shop);
  await authorize(page, 'Vercel', shop);

  const { origin } = new URL(page.url());
  const send = async (method: 'post' | 'put', path: string, data: object) => {
    const response = await page.request[method](`/api${path}`, { data, headers: { origin } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await send('put', '/connections/render', { token: `rnd_${shop}` });
  await send('put', '/connections/npm', { account: shop });
  const [web] = await (await page.request.get('/api/connections/vercel/projects')).json();
  const [payments] = await (await page.request.get('/api/connections/render/services')).json();
  const { id: project } = await send('post', '/projects', { name: 'Tienda' });
  const add = async (component: object) => {
    const [added] = await send('post', `/projects/${project}/components`, component);
    return `/components/${added.id}`;
  };
  const byWorkflow = (name: string, file: string, input: string) => ({
    name,
    branch: 'main',
    workflow: file,
    workflowInput: input,
    workflowAccepts: input,
    url: `https://${name}.${shop}.example.com`,
  });
  return {
    ...account,
    shop,
    project: `/projects/${project}`,
    api: await add({
      target: 'server',
      name: 'API',
      repository: `${shop}/api`,
      environments: [
        byWorkflow('pre', 'deploy-pre.yml', 'ref'),
        byWorkflow('pro', 'deploy-prod.yml', 'tag'),
      ],
    }),
    web: await add({
      target: 'vercel',
      name: 'Web',
      externalId: web.id,
      environments: [
        { name: 'pro', branch: 'main' },
        { name: 'pre', branch: null },
      ],
    }),
    payments: await add({ target: 'render', name: 'Pagos', externalId: payments.id }),
    failNext: () => page.request.patch(`/test/shops/${shop}`, { data: { failNext: true } }),
  };
}

async function choose(page: Page, type: RegExp) {
  await page.getByRole('checkbox', { name: type }).check();
  await button(page, 'Continuar').click();
}

test('a superadmin invites somebody, who connects everything and adds a component', async ({
  nexus,
  page,
}) => {
  const admin = await nexus.account({ username: 'raiz', role: 'superadmin' });
  await openInvitation(nexus, page, admin.username);
  await expect(heading(page, 'App de autenticación')).toBeVisible();
  const secret = (await page.getByRole('definition').innerText()).replace(/\s/g, '');
  await page.getByRole('textbox', { name: 'Código' }).fill(await nexus.authenticator(secret));
  await expect(heading(page, 'Códigos de recuperación')).toBeFocused();
  await button(page, 'Los he guardado').click();

  await link(page, 'Nuevo usuario').click();
  const username = nexus.name('luz');
  await expect(page.getByRole('textbox', { name: 'Usuario' })).toBeFocused();
  await page.keyboard.type(username);
  await page.getByLabel('Correo').fill(`${username}@example.com`);
  await button(page, 'Crear e invitar').click();
  await expect(page.getByText('Invitación enviada')).toBeVisible();

  await page.context().clearCookies();
  await openInvitation(nexus, page, username);
  await button(page, /Código por correo/).click();
  await expect(heading(page, 'Conexiones')).toBeVisible();

  const shop = nexus.name('huerta');
  await page.request.post(`/test/shops/${shop}/previews`);
  await page.route(/^https:\/\/(github|vercel)\.com\//, (route) => route.fulfill({ body: '' }));
  await authorize(page, 'GitHub', shop);
  await authorize(page, 'Vercel', shop);
  await link(page, 'Conectar Render').click();
  await page.getByLabel('Clave de Render', { exact: true }).fill('rnd_mala');
  await expect(button(page, 'Conectar')).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Render no acepta esta clave')).toBeVisible();
  await expect(page.getByLabel('Clave de Render', { exact: true })).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(`rnd_${shop}`);
  await expect(button(page, 'Conectar')).toBeEnabled();
  await page.keyboard.press('Enter');
  await link(page, 'Conectar npm').click();
  await page.getByLabel('Organización o usuario').fill(shop);
  await expect(button(page, 'Conectar')).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(page.getByText('npm conectado')).toBeVisible();

  await button(page, 'Crear primer proyecto').click();
  await expect(page.getByLabel('Nombre')).toBeFocused();
  await page.keyboard.type('Tienda');
  await expect(page.getByLabel('Nombre')).toHaveValue('Tienda');
  await expect(button(page, 'Crear')).toBeEnabled();
  const created = page.waitForResponse('/api/projects');
  await page.keyboard.press('Enter');
  expect((await created).status()).toBe(201);
  await expect(heading(page, 'Tienda')).toBeVisible();
  await link(page, 'Añadir componente').click();
  await choose(page, /Servidor con Docker/);
  await page.getByRole('radio', { name: /^api/ }).check();
  for (const step of [2, 3, 4]) {
    await button(page, 'Siguiente').click();
    await expect(page.getByText(`${step} de 4`)).toBeAttached();
  }
  await button(page, 'Añadir').click();
  await expect(page.getByRole('heading', { name: 'Componente añadido' })).toBeVisible();
  await link(page, 'Ir al proyecto').click();
  await expect(link(page, /^api GitHub Actions/)).toBeVisible();

  await link(page, 'Añadir componente').click();
  await choose(page, /Librerías npm/);
  await page.getByRole('checkbox', { name: 'Seleccionar todas' }).check();
  await expect(button(page, 'Añadir 3')).toBeEnabled();
  await page.getByRole('checkbox', { name: /iconos/ }).uncheck();
  await button(page, 'Añadir 2').click();
  await expect(page.getByText('2 librerías', { exact: true })).toBeVisible();
  await link(page, 'Añadir más').click();
  await choose(page, /Librerías npm/);
  await expect(page.getByRole('checkbox', { name: /^@/ })).toHaveCount(1);
  await expect(page.getByRole('checkbox', { name: /iconos/ })).toBeVisible();
});

test('a version goes through PRE and its approval to PRO, and back', async ({ nexus, page }) => {
  const { username, api, failNext } = await openShop(nexus, page);
  await page.goto(api);
  await environment(page, 'PRE').getByRole('link', { name: 'Desplegar' }).click();
  await failNext();
  await button(page, 'Desplegar en PRE').click();
  await expect(page.getByRole('link', { name: 'Proyectos', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await button(page, 'Repetir fallidas').click(RUN);

  const approve = button(page, 'Aprobar para PRO');
  await expect(approve).toBeEnabled(RUN);
  await approve.click();
  await expect(page.getByLabel('Escribe PRO')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(approve).toBeFocused();
  await approve.click();
  await confirmPro(page, 'Desplegar en PRO');
  await expect(link(page, 'Ver en PRO')).toBeVisible(RUN);

  await page.goto(`${api}/deploy?environment=pre`);
  await page.getByLabel('Versión').selectOption('v1.1.0');
  await button(page, 'Desplegar en PRE').click();
  await expect(approve).toBeEnabled(RUN);
  await approve.click();
  await confirmPro(page, 'Desplegar en PRO');
  await expect(link(page, 'Ver en PRO')).toBeVisible(RUN);

  await page.goto(`${api}/history`);
  await look(page, 'historial-del-proyecto');
  await link(page, /v1\.2\.0/)
    .filter({ visible: true })
    .click();
  await button(page, 'Volver a esta versión').click();
  await confirmPro(page, 'Volver a esta versión');
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Activa', { exact: true })).toBeVisible(RUN);

  const mails = await (await page.request.get(`/test/mails/${username}@example.com`)).json();
  expect(mails.map(({ subject }: { subject: string }) => subject)).toEqual([
    'PRE · Ha fallado Tienda · API',
    'PRO · Tienda · API espera tu aprobación',
    'PRO · Tienda · API espera tu aprobación',
  ]);
});

test('Vercel and Render go to PRO and back', async ({ nexus, page }) => {
  const { web, payments } = await openShop(nexus, page);
  const goBack = button(page, 'Volver a esta versión');
  const goBackTo = (version: string) =>
    page.locator('tr, li').filter({ hasText: version }).locator(goBack);
  await page.goto(web);
  await expect(goBack).toHaveCount(1);
  await button(page, 'Pasar a PRO').click();
  await confirmPro(page, 'Pasar a PRO');
  await expect(environment(page, 'PRO')).toContainText('N.º 4', RUN);
  await goBackTo('N.º 3').click();
  await confirmPro(page, 'Volver a esta versión');
  await expect(environment(page, 'PRO')).toContainText('N.º 3', RUN);
  await expect(page.getByText('Despliegue automático en pausa')).toBeVisible();
  await button(page, 'Reanudar').click();
  await expect(page.getByText('Despliegue automático en pausa')).toBeHidden();

  await page.goto(payments);
  const deploy = button(page, /^Desplegar \w{7}$/);
  await deploy.click();
  await expect(page.getByRole('dialog').getByText('N.º 3')).toBeVisible();
  await page.route('**/deployments', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await confirmPro(page, 'Desplegar');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(deploy).toBeHidden();
  await expect(environment(page, 'PRO')).toContainText('N.º 3', RUN);

  await page.unroute('**/deployments');
  await goBackTo('N.º 2').click();
  await confirmPro(page, 'Volver a esta versión');
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.keyboard.press('Escape');
  const running = link(page, /Volver a esta versión en PRO/);
  await expect(running).toContainText('N.º 2');
  await look(page, 'volviendo');
  await expect(goBack).toHaveCount(0);
  await page.goto(`${payments}/history`);
  await expect(page.getByText('N.º 2').filter({ visible: true })).toBeVisible();
  await look(page, 'historial');
  await page.goto(payments);
  await expect(running).toBeHidden(RUN);
  await expect(environment(page, 'PRO')).toContainText('N.º 4', RUN);
});

test('Vercel deploys to an empty PRE', async ({ nexus, page }) => {
  const { web } = await openShop(nexus, page, { previews: false });
  await page.goto(web);
  await expect(environment(page, 'PRE')).toContainText('Sin desplegar');
  await look(page, 'pre-vacio');
  await environment(page, 'PRE').getByRole('link', { name: 'Desplegar' }).click();
  await button(page, 'Desplegar en PRE').click();
  await expect(page.getByText('Correcto', { exact: true })).toBeVisible(RUN);
  await page.goto(web);
  await expect(environment(page, 'PRE')).toContainText('Lista');
  await expect(environment(page, 'PRE').getByRole('link', { name: 'Desplegar' })).toHaveCount(0);
});

test('connecting from a new component returns to it', async ({ nexus, page }) => {
  const shop = nexus.name('huerta');
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
  await page.route(/^https:\/\/(github|vercel)\.com\//, (route) => route.fulfill({ body: '' }));
  await page.goto('/projects/new');
  await page.getByLabel('Nombre').fill('Tienda');
  await button(page, 'Crear').click();
  await link(page, 'Añadir componente').click();
  await expect(page.getByRole('checkbox', { name: /Web/ })).toHaveCount(0);
  await page.request.post(`/test/shops/${shop}/previews`);
  await page.getByRole('checkbox', { name: /Librerías/ }).check();
  await authorize(page, 'Vercel', shop);
  await expect(page).toHaveURL(/components\/new\?types=npm,vercel$/);
  await expect(page.getByRole('checkbox', { name: /Web/ })).toBeChecked();
  await page.getByRole('checkbox', { name: /Librerías/ }).uncheck();
  await button(page, 'Continuar').click();
  await authorize(page, 'GitHub', shop);
  await expect(page).toHaveURL(/components\/new\?type=vercel$/);
  await page.locator('label.choice', { hasText: /^web/ }).click();
  await button(page, 'Siguiente').click();
  await expect(page).toHaveURL(/components\/new\?type=vercel&step=2$/);
  await expect(page.getByLabel('Rama')).toHaveCount(2);
  await page.goto(page.url().replace('vercel&step=2', 'vercel'));
  await link(page, /^(Tipo de componente|Volver)$/)
    .first()
    .click();
  await link(page, 'Conectar Render').click();
  await page.getByLabel('Clave de Render', { exact: true }).fill(`rnd_${shop}`);
  await button(page, 'Conectar').click();
  await expect(page.getByText('Render conectado')).toBeVisible();
  await expect(page).toHaveURL(/components\/new\?types=vercel,render$/);
  await page.getByRole('checkbox', { name: /Web/ }).uncheck();
  await button(page, 'Continuar').click();
  await expect(page.getByRole('radio', { name: /./ }).first()).toBeAttached();
  await expect(page).toHaveURL(/components\/new\?type=render$/);
});

test('a schedule deploys by itself', async ({ nexus, page }) => {
  const { id, api } = await openShop(nexus, page);
  await page.goto('/schedules');
  await link(page, 'Programar').click();
  await page.getByRole('group', { name: 'Entorno' }).getByText('PRE').click();
  await button(page, 'Programar').click();
  await expect(page.getByText('Programado para mañana, 03:00')).toBeVisible();
  await page.request.post(`/test/schedules/${id}/due`);
  await page.goto(api);
  await expect(environment(page, 'PRE')).toContainText('Lista', RUN);
});
