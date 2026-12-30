import { expect, type Nexus, PASSWORD, test } from './fixtures';

const COMMIT = '409e431'.padEnd(40, '0');
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

const environment = (name: 'pre' | 'pro', changes: object = {}) => ({
  name,
  branch: name === 'pre' ? 'staging' : 'main',
  url: null,
  deployed: { version: 'v1.2.0', number: null, commit: COMMIT, title: null, at: ago(90_000) },
  available: { version: null, commit: COMMIT },
  state: { kind: 'upToDate' },
  lastStatus: 'succeeded',
  checkedAt: ago(1),
  checkFailure: null,
  ...changes,
});
const component = (id: string, name: string, target = 'server', changes: object = {}) => ({
  id,
  projectId: 'shop',
  project: { id: 'shop', name: 'Tienda' },
  name,
  target,
  repository: `tienda/${id}`,
  state: { kind: 'upToDate' },
  approval: null,
  usesTemplate: false,
  versionSource: 'develop',
  deployments: [],
  environments: [environment('pre'), environment('pro')],
  ...changes,
});
const ci = (componentId: string, status: string, changes: object = {}) => ({
  componentId,
  repository: `tienda/${componentId}`,
  branch: 'develop',
  commit: COMMIT,
  status,
  startedAt: ago(160),
  finishedAt: ['running', 'queued'].includes(status) ? null : ago(250),
  failed: status === 'failed' ? ['Tests'] : [],
  ...changes,
});
const deployment = (componentId: string, changes: object = {}) => ({
  componentId,
  id: 'run',
  environment: 'pro',
  kind: 'deploy',
  status: 'running',
  version: 'v1.3.0',
  commit: COMMIT,
  number: null,
  stages: ['succeeded', 'succeeded', 'running', 'waiting'].map((status, id) => ({
    id: String(id),
    status,
  })),
  startedAt: ago(130),
  usual: 185,
  ...changes,
});
const api = component('api', 'API');
const web = component('web', 'Web', 'vercel');
const usual = { total: 460, jobs: {}, steps: {} };

type Answers = Record<string, unknown>;

async function answer({ page }: Nexus, components: object[], changes: Answers = {}) {
  const answers: Answers = {
    '/projects/shop': { id: 'shop', name: 'Tienda', components },
    '/projects/shop/versions': { api: 'v1.3.0' },
    '/projects/shop/history': { components: [], entries: [], incomplete: false },
    '/projects/shop/activity': [],
    '/projects/shop/ci': [],
    '/components/api': api,
    '/components/api/refresh': api,
    '/components/web/refresh': web,
    '/components/api/pending': [],
    '/components/api/operations': { operations: [], autoDeployPaused: false },
    '/components/api/version': {
      source: 'develop',
      latest: 'v1.2.0',
      tag: 'v1.3.0',
      commits: [{ commit: COMMIT, title: 'Buscar por zona', url: '', createdAt: ago(4_000) }],
    },
    '/components/api/activity': [],
    '/components/api/ci': [],
    '/components/api/version/ci/usual': usual,
    ...changes,
  };
  await page.route(
    (url) => /^\/api\/(components|projects)\//.test(url.pathname),
    async (route) => {
      const found = answers[new URL(route.request().url()).pathname.replace('/api', '')];
      const body = found instanceof Promise ? await found : found;
      if (body === undefined) return route.fulfill({ status: 503, json: { code: 'unexpected' } });
      return route.fulfill({ json: body });
    },
  );
  return answers;
}

test.beforeEach(async ({ nexus }) => {
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
});

test('says what each component of a project is doing', async ({ nexus, page, isMobile }) => {
  let open = (_: unknown) => {};
  const answers = await answer(nexus, [api, web], {
    '/projects/shop/ci': new Promise((resolve) => {
      open = resolve;
    }),
    '/projects/shop/activity': [deployment('web', { version: null, number: 12 })],
  });
  await page.goto('/projects/shop');
  const bar = page.getByRole('region', { name: 'Estado de Tienda' });
  await expect(bar.getByRole('status', { name: 'Cargando el estado' })).toBeVisible();
  await nexus.expectAccessible();
  open([ci('api', 'running')]);

  const rows = bar.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Web · Ocupado · Desplegando la n.º 12 en PRO');
  await expect(rows.last()).toContainText('API · Ocupado · CI de develop en curso');
  await expect(
    rows.last().getByText(isMobile ? 'Quedan 5 min' : /Quedan unos 5 min/),
  ).toBeVisible();
  await expect(rows.first().getByRole('link')).toHaveAttribute('href', '/operations/run');
  await expect(rows.last().getByRole('link')).toHaveAttribute(
    'href',
    '/components/api/versions/new',
  );
  await nexus.expectAccessible();

  answers['/projects/shop/ci'] = [ci('api', 'failed')];
  answers['/projects/shop/activity'] = [];
  await expect(rows.first()).toContainText('API · Bloqueado · CI de develop con fallos');
  await expect(rows.last()).toContainText('Web · Libre');
  await nexus.expectAccessible();
});

test('shows PRE and PRO at once', async ({ nexus, page }) => {
  const pre = deployment('api', { id: 'pre', environment: 'pre', stages: [], queued: true });
  const answers = await answer(nexus, [api, web], {
    '/projects/shop/activity': [deployment('api', { id: 'pro' }), pre],
    '/components/api/activity': [deployment('api', { id: 'pro' }), pre],
  });
  await page.goto('/projects/shop');
  const rows = page.getByRole('region', { name: 'Estado de Tienda' }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('API · Ocupado · Desplegando v1.3.0 en PRO');
  await expect(rows.nth(1)).toContainText('API · Ocupado · v1.3.0 en cola para PRE');
  await expect(rows.nth(1).getByRole('progressbar')).toHaveCount(0);
  await expect(rows.nth(1).getByRole('link')).toHaveAttribute('href', '/operations/pre');
  await nexus.expectAccessible();

  answers['/projects/shop/activity'] = [deployment('api', { id: 'pre', environment: 'pre' })];
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('API · Ocupado · Desplegando v1.3.0 en PRE');

  await page.goto('/components/api');
  const own = page.getByRole('region', { name: 'Estado de API' }).getByRole('listitem');
  await expect(own).toHaveCount(2);
  await expect(own.first()).toContainText('Ocupado · Desplegando v1.3.0 en PRO');
  await expect(own.first().getByText('API')).toHaveCount(0);
  await nexus.expectAccessible();
});

test('keeps the bar short when a lot is going on', async ({ nexus, page }) => {
  const names = ['Pagos', 'Tareas', 'Avisos', 'GasolinaRadar-administracion', 'Informes'];
  const others = names.map((name) => component(name.toLowerCase(), name));
  await answer(nexus, [api, web, ...others], {
    '/projects/shop/ci': [ci('api', 'failed'), ci('informes', 'queued')],
    '/projects/shop/activity': [
      deployment('pagos', { status: 'waiting' }),
      deployment('gasolinaradar-administracion', { id: null, stages: [], usual: null }),
      deployment('avisos'),
    ],
  });
  await page.goto('/projects/shop');
  const bar = page.getByRole('region', { name: 'Estado de Tienda' });
  await expect(bar.getByRole('listitem').filter({ visible: true })).toHaveCount(4);
  await expect(bar.getByText('Web y Tareas')).toBeVisible();
  await expect(bar.getByText('Libres')).toBeVisible();
  await expect(bar.getByText('v1.3.0 por aprobar en PRO')).toBeVisible();
  await bar.getByText('2 más').click();
  await expect(bar.getByText('CI de develop en cola')).toBeVisible();
  await nexus.expectAccessible();
});

test('admits what it does not know and asks again', async ({ nexus, page }) => {
  const answers = await answer(nexus, [api, web], {
    '/projects/shop/ci': [{ componentId: 'api', status: 'unknown' }],
  });
  await page.goto('/projects/shop');
  const bar = page.getByRole('region', { name: 'Estado de Tienda' });
  await expect(bar.getByRole('listitem').first()).toContainText('API · Sin datos');
  await expect(bar.getByRole('listitem').last()).toContainText('Web · Libre');
  await nexus.expectAccessible();
  answers['/projects/shop/ci'] = [ci('api', 'passed')];
  await bar.getByRole('button', { name: 'Reintentar' }).click();
  await expect(bar.getByRole('listitem')).toHaveCount(1);
  await expect(bar.getByText('CI en verde · Hace 4 min')).toBeVisible();
});

test('wraps long names inside the bar', async ({ nexus, page, isMobile }) => {
  const names = ['botones', 'iconos', 'formularios-compartidos'].map((name) => `@comercio/${name}`);
  const libraries = names.map((name, index) => component(`lib${index}`, name, 'npm'));
  const answers = await answer(nexus, [api, ...libraries], {
    '/projects/shop/activity': [deployment('api')],
  });
  const bar = page.getByRole('region', { name: 'Estado de Tienda' });
  const expectInside = async (label: string) => {
    const row = bar.getByRole('listitem').filter({ hasText: label });
    await expect(row).toContainText(
      `${names.join(', ').replace(/, (?=[^,]*$)/, ' y ')} · ${label}`,
    );
    const room = await row.evaluate((element) => {
      const { right } = element.getBoundingClientRect();
      const texts = [...element.querySelectorAll('.status-text span, strong')];
      return right - Math.max(...texts.map((text) => text.getBoundingClientRect().right));
    });
    expect(room).toBeGreaterThanOrEqual(12);
  };
  for (const width of isMobile ? [390, 320] : [1280]) {
    await page.setViewportSize({ width, height: 844 });
    answers['/projects/shop/ci'] = [];
    await page.goto('/projects/shop');
    await expectInside('Libres');
    await nexus.expectAccessible();

    answers['/projects/shop/ci'] = libraries.map(({ id }) => ({
      componentId: id,
      status: 'unknown',
    }));
    await page.reload();
    await expectInside('Sin datos');
    await nexus.expectAccessible();
  }
});

test('says in the component why no version can be created', async ({ nexus, page }) => {
  const answers = await answer(nexus, [api], { '/components/api/ci': [ci('api', 'running')] });
  await page.goto('/components/api');
  const bar = page.getByRole('region', { name: 'Estado de API' });
  const create = page.getByRole('link', { name: 'Crear v1.3.0' }).filter({ visible: true });
  await expect(bar.getByText('CI de develop en curso')).toBeVisible();
  await expect(bar.getByText('API')).toHaveCount(0);
  await expect(create).not.toHaveClass(/primary/);
  await nexus.expectAccessible();

  answers['/components/api/ci'] = [ci('api', 'passed')];
  await page.reload();
  await expect(bar.getByText('v1.3.0 lista · CI en verde')).toBeVisible();
  await expect(create).toHaveClass(/primary/);

  answers['/components/api/activity'] = [deployment('api')];
  answers['/components/api/operations'] = {
    operations: [{ ...deployment('api'), createdAt: ago(130), finishedAt: null, stages: [] }],
    autoDeployPaused: false,
  };
  await page.reload();
  await expect(bar.getByText('Desplegando v1.3.0 en PRO')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Crear v1.3.0' }).filter({ visible: true }),
  ).toBeDisabled();
  await nexus.expectAccessible();

  answers['/components/api/activity'] = [];
  answers['/components/api/operations'] = { operations: [], autoDeployPaused: false };
  await expect(bar.getByText('Libre')).toBeVisible();
  await expect(create).toBeVisible();
});
