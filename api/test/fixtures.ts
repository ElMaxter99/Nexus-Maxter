import type { Database } from '../src/db/database';
import { components, connections, environments, projects, users } from '../src/db/schema';

const createdAt = new Date('2026-12-23T20:00:00Z');

export async function seedUser(database: Database, userId: string) {
  await database.insert(users).values({
    id: userId,
    username: userId,
    email: `${userId}@example.com`,
    role: 'user',
    status: 'active',
    createdAt,
  });
  await database.insert(connections).values({
    userId,
    id: 'vercel',
    provider: 'vercel',
    account: 'demo',
    encryptedCredential: 'v1.fake.fake',
    createdAt,
  });
  await database.insert(projects).values({ userId, id: 'shop', name: 'Tienda', createdAt });
  await database.insert(components).values([
    {
      userId,
      id: 'web',
      projectId: 'shop',
      name: 'Web',
      repository: 'demo/web',
      target: 'vercel',
      connectionId: 'vercel',
      externalId: 'prj_demo',
      createdAt,
    },
    {
      userId,
      id: 'api',
      projectId: 'shop',
      name: 'API',
      repository: 'demo/api',
      target: 'server',
      createdAt,
    },
  ]);
  await database.insert(environments).values([
    { userId, componentId: 'api', name: 'pro', branch: 'main', deployedVersion: 'v1.2.0' },
    { userId, componentId: 'api', name: 'pre', branch: 'develop' },
  ]);
}
