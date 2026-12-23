import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase } from '#test-database';
import type { Database } from '../src/db/database';
import { findProject, listProjects } from '../src/db/projects';
import { components, connections, environments, users } from '../src/db/schema';
import { seedUser } from './fixtures';

describe('projects', () => {
  let database: Database;

  beforeEach(async () => {
    database = await createTestDatabase();
    await seedUser(database, 'ana');
  });

  it('groups components with their environments', async () => {
    const project = await findProject(database, 'ana', 'shop');

    expect(project?.name).toBe('Tienda');
    expect(project?.components.map((component) => component.name)).toEqual(['API', 'Web']);
    expect(project?.components[0]?.environments.map(({ name }) => name)).toEqual(['pre', 'pro']);
    expect(project?.components[1]?.environments).toEqual([]);
  });

  it('keeps users apart even when their ids match', async () => {
    await seedUser(database, 'leo');
    await database
      .update(components)
      .set({ name: 'Backend' })
      .where(and(eq(components.userId, 'leo'), eq(components.id, 'api')));

    const project = await findProject(database, 'ana', 'shop');

    expect(project?.components.map((component) => component.name)).toEqual(['API', 'Web']);
    expect(await listProjects(database, 'ana')).toHaveLength(1);
    expect(await findProject(database, 'eva', 'shop')).toBeUndefined();
  });

  it('rejects a component that points to another user', async () => {
    await seedUser(database, 'leo');
    await database.insert(connections).values({
      userId: 'leo',
      id: 'render',
      provider: 'render',
      account: 'leo',
      encryptedCredential: 'v1.fake.fake',
      createdAt: new Date(),
    });

    const update = async () =>
      database
        .update(components)
        .set({ connectionId: 'render' })
        .where(and(eq(components.userId, 'ana'), eq(components.id, 'web')));

    await expect(update()).rejects.toThrow();
  });

  it('refuses to delete a connection in use', async () => {
    const remove = async () => database.delete(connections).where(eq(connections.userId, 'ana'));

    await expect(remove()).rejects.toThrow();
  });

  it('removes everything a component owned', async () => {
    await database.delete(components).where(eq(components.userId, 'ana'));

    expect(await database.select().from(environments)).toEqual([]);
    expect(await database.select().from(users)).toHaveLength(1);
  });
});
