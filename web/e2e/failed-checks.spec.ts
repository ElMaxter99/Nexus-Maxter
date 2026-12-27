import { expect, PASSWORD, test } from './fixtures';

const REPOSITORY = 'gasolinaradar/dgt-ev-collector';
const now = new Date().toISOString();

const environment = (failing: boolean) => ({
  name: 'pro',
  branch: null,
  url: null,
  deployed: failing
    ? null
    : { version: '1.6.4', number: null, commit: 'a1', title: null, at: null },
  available: { version: failing ? null : '1.6.4', commit: failing ? null : 'a1' },
  state: { kind: failing ? 'unknown' : 'upToDate' },
  lastStatus: null,
  checkedAt: failing ? null : now,
  checkFailure: failing ? 'permissions' : null,
  failingProvider: failing ? 'github' : null,
});
const library = (failing: boolean) => ({
  id: 'dgt',
  projectId: 'radar',
  project: { id: 'radar', name: 'GasolinaRadar' },
  name: 'dgt-ev-collector',
  target: 'npm',
  repository: REPOSITORY,
  state: { kind: failing ? 'unknown' : 'upToDate' },
  approval: null,
  usesTemplate: false,
  deployments: [],
  environments: [environment(failing)],
});
const summary = (failure: object) => [
  {
    id: 'radar',
    name: 'GasolinaRadar',
    lastActivityAt: now,
    components: [
      {
        id: 'dgt',
        name: 'dgt-ev-collector',
        target: 'npm',
        state: { kind: 'unknown' },
        approval: null,
        checkFailure: 'permissions',
        failingProvider: 'github',
        ...failure,
      },
    ],
  },
];

test.beforeEach(async ({ nexus }) => {
  await nexus.signIn(
    await nexus.account({ username: 'ana', password: PASSWORD, secondFactor: 'app' }),
  );
});

test('says which library fails and why, and forgets it once it works', async ({ nexus, page }) => {
  let renamed = false;
  const answers: Record<string, () => unknown> = {
    'GET /projects': () => summary({}),
    'GET /connections': () => [],
    'GET /components/dgt': () => library(!renamed),
    'GET /components/dgt/pending': () => [],
    'GET /components/dgt/dependents': () => [],
    'GET /components/dgt/operations': () => ({ operations: [], autoDeployPaused: null }),
    'POST /components/dgt/refresh': () => library(!renamed),
  };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api', '');
    const answer = answers[`${request.method()} ${path}`];
    return answer ? route.fulfill({ json: answer() }) : route.continue();
  });

  await page.goto('/projects');
  await expect(page.getByText('Sin acceso a su repositorio en GitHub')).toBeVisible();
  await expect(page.getByText('npm no responde')).toHaveCount(0);
  await nexus.expectAccessible();
  await page.getByRole('link', { name: 'Ver dgt-ev-collector' }).click();

  await expect(page).toHaveURL(/\/libraries\/dgt$/);
  await expect(page.getByText('Sin acceso al repositorio en GitHub')).toBeVisible();
  await expect(page.getByText(REPOSITORY)).toBeVisible();
  await nexus.expectAccessible();

  renamed = true;
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('Al día')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
});

test('offers to try again when npm does not answer', async ({ page }) => {
  await page.route('**/api/projects', (route) =>
    route.fulfill({ json: summary({ checkFailure: 'unreachable', failingProvider: 'npm' }) }),
  );
  await page.goto('/projects');
  await expect(page.getByText('npm no responde')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeEnabled();
});
