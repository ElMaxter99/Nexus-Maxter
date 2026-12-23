import { join } from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const path = (relative: string) => join(import.meta.dirname, relative);

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: { '#test-database': path('test/runtime/node.ts') } },
        test: { name: 'node', include: ['test/**/*.test.ts', 'test/**/*.node-test.ts'] },
      },
      {
        resolve: { alias: { '#test-database': path('test/runtime/workers.ts') } },
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: path('wrangler.jsonc') },
            miniflare: {
              bindings: { TEST_MIGRATIONS: await readD1Migrations(path('migrations')) },
            },
          })),
        ],
        test: { name: 'workers', include: ['test/**/*.test.ts'] },
      },
    ],
  },
});
