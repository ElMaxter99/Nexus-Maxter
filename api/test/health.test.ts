import { expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { createApp } from '../src/app';
import type { Database } from '../src/db/database';

it('answers when the database is available', async () => {
  const response = await createApp(await createTestDatabase()).request('/health');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

it('reports an unavailable database without details', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const broken = {
    run: () => Promise.reject(new Error('disk failure')),
  } as unknown as Database;

  const response = await createApp(broken).request('/health');

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: 'unavailable' });
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});
