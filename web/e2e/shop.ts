import { generateKeyPairSync } from 'node:crypto';
import { saveConnection } from '../../api/src/connections/connections';
import { saveNpmAccount } from '../../api/src/connections/npm-accounts';
import {
  components,
  deployments,
  environments,
  integrations,
  operations,
  projects,
} from '../../api/src/db/schema';
import type { Services } from '../../api/src/services';

export const SHOP = { account: 'tienda', project: 'Tienda' };

export type Commit = {
  sha: string;
  html_url: string;
  commit: { message: string; committer: { date: string } };
};

type EnvironmentRow = typeof environments.$inferInsert;

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

export async function configureIntegrations({ database, cipher, now }: Services) {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const github = {
    appId: '1234',
    slug: 'nexus-demo',
    clientId: 'Iv1.demo',
    clientSecret: 'demo',
    privateKey,
    webhookSecret: 'demo',
  };
  const telegram = {
    token: '700000:valido-valido-valido',
    username: 'nexus_demo_bot',
    webhookSecret: 'demo',
  };
  const vercel = { slug: 'nexus-demo', clientId: 'oac_demo', clientSecret: 'demo' };
  await database.insert(integrations).values([
    {
      provider: 'github',
      encryptedConfiguration: await cipher.encrypt(JSON.stringify(github), {
        use: 'githubIntegration',
      }),
      updatedAt: now(),
    },
    {
      provider: 'vercel',
      encryptedConfiguration: await cipher.encrypt(JSON.stringify(vercel), {
        use: 'vercelIntegration',
      }),
      updatedAt: now(),
    },
    {
      provider: 'telegram',
      encryptedConfiguration: await cipher.encrypt(JSON.stringify(telegram), {
        use: 'telegramIntegration',
      }),
      updatedAt: now(),
    },
  ]);
}

const inServer = (name: 'pre' | 'pro', version: string) => ({
  name,
  branch: 'main',
  workflow: 'desplegar.yml',
  deployedCommit: '41ab4c9e2f',
  deployedVersion: version,
  deployedAt: hoursAgo(20),
  lastStatus: 'succeeded' as const,
  availableCommit: '41ab4c9e2f',
  availableVersion: 'v1.4.0',
  comparison: 'identical' as const,
  pendingCommits: 0,
});

const stagesUpTo = (done: number) =>
  ['Pruebas', 'Imagen', 'Servidor', 'Comprobar web'].map((name, index) => ({
    id: name,
    name,
    status:
      index < done
        ? ('succeeded' as const)
        : index === done
          ? ('running' as const)
          : ('waiting' as const),
    startedAt: null,
    finishedAt: null,
    steps: [],
  }));

/** A project with one component of each kind, already checked with their providers. */
export async function openShop(services: Services, userId: string) {
  const { database } = services;
  const connect = saveConnection.bind(null, services, userId);
  const installations = [
    { id: 1, account: 'ana-dev', kind: 'personal' as const },
    { id: 2, account: SHOP.account, kind: 'organization' as const },
  ];
  await connect('github', 'ana-dev', { installations });
  await connect('vercel', 'ana-dev', { method: 'token', token: 'demo', teamId: null });
  await connect('render', 'Tienda', { token: 'demo' });
  await saveNpmAccount(services, userId, SHOP.account);

  const projectId = crypto.randomUUID();
  await database
    .insert(projects)
    .values({ userId, id: projectId, name: SHOP.project, createdAt: hoursAgo(900) });

  const add = async (
    component: Omit<
      typeof components.$inferInsert,
      'userId' | 'id' | 'projectId' | 'repository' | 'createdAt'
    >,
    rows: Omit<EnvironmentRow, 'userId' | 'componentId'>[],
  ) => {
    const id = crypto.randomUUID();
    const key = { userId, componentId: id };
    await database.insert(components).values({
      ...component,
      userId,
      id,
      projectId,
      repository: `tienda/${component.name.toLowerCase().replace('@tienda/', '')}`,
      createdAt: hoursAgo(800),
    });
    for (const row of rows) {
      await database.insert(environments).values({ checkedAt: new Date(), ...key, ...row });
    }
    return key;
  };
  const deploy = async (
    key: { userId: string; componentId: string },
    names: string[],
    changes: Partial<typeof deployments.$inferInsert> = {},
  ) => {
    for (const [index, title] of names.entries()) {
      const number = names.length - index + 40;
      await database.insert(deployments).values({
        ...key,
        environment: 'pro',
        externalId: `dpl_${number}`,
        number,
        commit: `${number}ab4c9e2f`,
        branch: 'main',
        title,
        status: 'succeeded',
        createdAt: hoursAgo(20 + index * 70),
        ...(index === 1 && changes),
      });
    }
  };

  const web = await add(
    { name: 'Web', target: 'vercel', connectionId: 'vercel', externalId: 'p1' },
    [
      {
        name: 'pro',
        branch: 'main',
        url: 'https://tienda.example.com',
        deployedId: 'dpl_43',
        deployedCommit: '43ab4c9e2f',
        deployedAt: hoursAgo(20),
        lastStatus: 'succeeded',
        availableCommit: '0f3a9c1d7',
        comparison: 'ahead',
        pendingCommits: 3,
      },
      {
        name: 'pre',
        branch: null,
        url: 'https://pre.tienda.example.com',
        deployedCommit: '0f3a9c1d7',
        deployedAt: hoursAgo(1),
        lastStatus: 'succeeded',
        availableCommit: '0f3a9c1d7',
        comparison: 'identical',
        pendingCommits: 0,
      },
    ],
  );
  await deploy(web, ['Carrito más rápido', 'Pago con Bizum', 'Portada de otoño'], {
    status: 'failed',
  });
  const api = await add(
    { name: 'API', target: 'render', connectionId: 'render', externalId: 'srv-1' },
    [
      {
        name: 'pro',
        branch: 'main',
        url: 'https://api.tienda.example.com',
        deployedId: 'dpl_41',
        deployedCommit: '41ab4c9e2f',
        deployedVersion: 'v2.4.0',
        deployedAt: hoursAgo(20),
        lastStatus: 'succeeded',
        availableCommit: '0f3a9c1d7',
        availableVersion: 'v2.5.0',
        comparison: 'ahead',
        pendingCommits: 3,
      },
    ],
  );
  await deploy(api, ['Pedidos por correo']);
  await add({ name: 'App', target: 'mobile', connectionId: 'github' }, [
    { name: 'pro', branch: 'main', workflow: 'publicar.yml' },
  ]);
  const panel = await add({ name: 'Panel', target: 'server', connectionId: 'github' }, [
    { ...inServer('pre', 'v1.3.0'), url: 'https://pre.panel.example.com' },
    { ...inServer('pro', 'v1.2.0'), url: 'https://panel.example.com' },
  ]);
  const operate = (hours: number, changes: Partial<typeof operations.$inferInsert>) =>
    database.insert(operations).values({
      ...panel,
      id: crypto.randomUUID(),
      environment: 'pre',
      kind: 'deploy',
      method: 'workflow',
      trigger: 'manual',
      commit: '41ab4c9e2f',
      version: 'v1.3.0',
      title: 'Turnos de reparto',
      status: 'succeeded',
      stages: stagesUpTo(4),
      createdAt: hoursAgo(hours),
      checkedAt: new Date(),
      finishedAt: new Date(hoursAgo(hours).getTime() + 372_000),
      ...changes,
    });
  await operate(0.05, {
    version: 'v1.4.0',
    status: 'running',
    stages: stagesUpTo(2),
    finishedAt: null,
  });
  await operate(20, {});
  await operate(30, { environment: 'pro', version: 'v1.2.0' });
  await operate(50, { version: 'v1.2.1', status: 'failed' });
  const library = (name: string, published: string, available: string) =>
    add({ name, target: 'npm', connectionId: `npm:${SHOP.account}`, externalId: name }, [
      {
        name: 'pro',
        branch: 'main',
        deployedCommit: '41ab4c9e2f',
        deployedVersion: published,
        availableCommit: published === available ? '41ab4c9e2f' : '0f3a9c1d7',
        availableVersion: available,
        comparison: published === available ? 'identical' : 'ahead',
        pendingCommits: published === available ? 0 : 3,
      },
    ]);
  await library('@tienda/botones', '3.1.0', '3.2.0');
  await library('@tienda/iconos', '1.8.2', '1.8.2');
  return projectId;
}
