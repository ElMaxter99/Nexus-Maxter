import { expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { createApp } from '../src/app';
import type { Database } from '../src/db/database';
import { projects } from '../src/db/schema';
import { createTestServices, signIn } from './support';

it('answers when the database is available', async () => {
  const { services } = await createTestServices(await createTestDatabase());
  const response = await createApp(services).request('/health');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

it('reports an unavailable database without details', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const broken = {
    run: () => Promise.reject(new Error('disk failure')),
  } as unknown as Database;
  const { services } = await createTestServices(broken);

  const response = await createApp(services).request('/health');

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: 'unavailable' });
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});

it('hands over the whole request, so that it ends although nobody waits for it', async () => {
  const { services } = await createTestServices(await createTestDatabase());
  const ana = await signIn(services, 'ana');
  const kept: Promise<unknown>[] = [];
  services.runInBackground = (_, task) => kept.push(task);

  void ana.post('/projects', { name: 'Tienda' });
  await vi.waitFor(() => expect(kept).toHaveLength(1));
  await kept[0];

  expect(await services.database.select().from(projects)).toHaveLength(1);
});

it('says its version in every answer, so that old pages know they are old', async () => {
  const { services } = await createTestServices(await createTestDatabase());
  const app = createApp(services);

  for (const path of ['/api/auth/session', '/api/projects']) {
    const { headers } = await app.request(path);
    expect(headers.get('X-Nexus-Version')).toBe(services.release.version);
  }
});
