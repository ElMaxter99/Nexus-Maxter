import { saveConnection } from '../src/connections/connections';
import { components, environments, integrations, projects } from '../src/db/schema';
import type { Services } from '../src/services';
import { gitRepository } from './git-repository';
import { pem } from './network';

export const REPO = 'https://api.github.com/repos/demo/api';
export const settings = {
  source: 'develop',
  target: 'main',
  align: ['develop', 'staging'],
  manifest: 'package.json',
  workflow: 'deploy-pro.yml',
  changelog: true,
};

export const manifest = (version: string) =>
  `${JSON.stringify({ name: 'api', version }, null, 2)}\n`;

export const checkRuns = (...conclusions: (string | null)[]) => ({
  check_runs: conclusions.map((conclusion, id) => ({
    id,
    name: `check ${id}`,
    status: conclusion ? 'completed' : 'in_progress',
    conclusion,
    app: { slug: 'demo' },
  })),
});

/** A component of ana with PRE, PRO and a version that is ready to be created. */
export async function seedVersionedApi(services: Services) {
  const { database, cipher, now } = services;
  const privateKey = (await pem('pkcs8')).text;
  const app = { appId: '1', slug: 'nexus', clientId: 'x', clientSecret: 'x', privateKey };
  await database.insert(integrations).values({
    provider: 'github',
    encryptedConfiguration: await cipher.encrypt(JSON.stringify(app), { use: 'githubIntegration' }),
    updatedAt: now(),
  });
  await saveConnection(services, 'ana-id', 'github', 'demo', {
    installations: [{ id: 1, account: 'demo', kind: 'personal' }],
  });
  const userId = 'ana-id';
  await database.insert(projects).values({ userId, id: 'shop', name: 'Tienda', createdAt: now() });
  await database.insert(components).values({
    userId,
    id: 'api',
    projectId: 'shop',
    name: 'API',
    repository: 'demo/api',
    target: 'server',
    connectionId: 'github',
    createdAt: now(),
  });
  await database.insert(environments).values([
    { userId, componentId: 'api', name: 'pre', branch: 'staging', workflow: 'deploy-pre.yml' },
    { userId, componentId: 'api', name: 'pro', branch: 'main', workflow: 'deploy-pro.yml' },
  ]);

  const git = gitRepository('demo/api', {
    files: {
      'package.json': manifest('1.3.0'),
      '.github/workflows/deploy-pro.yml': 'on:\n  push:\n    tags: ["v*"]\n',
      '.github/workflows/ci.yml': 'on: pull_request\n',
    },
  });
  const root = git.add('Primera', []);
  const released = git.add('Versión 1.2.0', [root]);
  git.tags['v1.2.0'] = { commit: released };
  git.heads.main = released;
  git.heads.staging = git.add('Alineado staging', [root, released]);
  git.heads.develop = git.add('Pagos con Bizum', [git.add('Buscar por zona', [released])]);
  return git;
}
