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

it('refuses changes from a page older than itself, but still lets it read', async () => {
  const { services } = await createTestServices(await createTestDatabase());
  services.release = { ...services.release, version: 'v1.9.2' };
  const ana = await signIn(services, 'ana');
  const create = (page: string) =>
    ana.send('POST', '/projects', { name: `Tienda ${page}` }, { 'x-nexus-app': page });

  expect(await create('v1.9.1')).toMatchObject({ status: 409, body: { code: 'appOutdated' } });
  expect(await services.database.select().from(projects)).toHaveLength(0);
  const read = await ana.send('GET', '/projects', undefined, { 'x-nexus-app': 'v1.9.1' });
  expect(read.status).toBe(200);

  for (const page of ['v1.9.2', 'v1.9.3', 'other']) {
    expect((await create(page)).status).toBeLessThan(300);
  }
});

it.each([
  '/auth/password/challenge',
  '/account/confirmation',
  '/schedules/preview',
  '/components/other/refresh',
  '/components/other/deployments/plan',
  '/versions/other/advance',
])('lets an old page go on with %s', async (path) => {
  const { services } = await createTestServices(await createTestDatabase());
  services.release = { ...services.release, version: 'v1.9.2' };
  const ana = await signIn(services, 'ana');
  const { body } = await ana.send('POST', path, {}, { 'x-nexus-app': 'v1.9.1' });
  expect(body?.code).not.toBe('appOutdated');
});

it('says its version when it refuses an old page', async () => {
  const { services } = await createTestServices(await createTestDatabase());
  services.release = { ...services.release, version: 'v1.9.2' };
  const { status, headers } = await createApp(services).request('/api/projects', {
    method: 'POST',
    headers: { origin: services.origin, 'x-nexus-app': 'v1.9.1' },
  });
  expect(status).toBe(409);
  expect(headers.get('X-Nexus-Version')).toBe('v1.9.2');
});
