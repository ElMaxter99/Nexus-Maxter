import type { Database } from '../src/db/database';
import {
  activity,
  attempts,
  components,
  connections,
  deployments,
  environments,
  operations,
  projects,
  sentMails,
  sessions,
  users,
} from '../src/db/schema';
import { planStages } from '../src/domain/stages';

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

/** Text that an export has to escape: quotes, line breaks, semicolons and emoji. */
export async function seedActivity(database: Database, userId: string) {
  const title = 'Cobros d\'or; -- "beta"\nSegunda línea\r\n🚀';
  const place = { userId, componentId: 'api', environment: 'pro' } as const;
  await database.insert(deployments).values({
    ...place,
    externalId: '1',
    number: 1,
    title,
    status: 'succeeded',
    createdAt,
  });
  await database.insert(operations).values({
    ...place,
    id: 'op-1',
    kind: 'deploy',
    method: 'workflow',
    trigger: 'manual',
    commit: 'c1',
    title,
    status: 'succeeded',
    stages: planStages([title]),
    createdAt,
  });
  await database.insert(sessions).values({
    tokenHash: 'token',
    id: 'session',
    userId,
    stage: 'active',
    firstFactor: 'password',
    device: 'Mac',
    createdAt,
    lastSeenAt: createdAt,
    expiresAt: createdAt,
  });
  await database.insert(attempts).values({ key: 'mail', count: 1, resetsAt: createdAt });
  await database.insert(sentMails).values({
    id: 'mail-1',
    userId,
    recipient: `${userId}@example.com`,
    kind: 'code',
    subject: title,
    status: 'failed',
    attempts: [{ at: createdAt.toISOString(), reason: 'quota' }],
    createdAt,
  });
  await database.insert(activity).values({
    id: 'activity-1',
    action: 'signIn',
    area: 'access',
    summary: title,
    status: 'succeeded',
    change: { before: null, after: title },
    createdAt,
  });
}
