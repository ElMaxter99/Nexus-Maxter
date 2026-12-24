import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';

const webDirectory = join(import.meta.dirname, '../../../web/dist/browser');

/** Serves the built web like Cloudflare does, with the same headers. */
export function serveWeb(api: Hono, directory = webDirectory) {
  if (!existsSync(directory)) return api;
  const headers = readHeaders(join(directory, '_headers'));
  const app = new Hono();
  app.all('/api/*', (context) => api.fetch(context.req.raw, context.env));
  app.get('/health', (context) => api.fetch(context.req.raw, context.env));
  app.use(async (context, next) => {
    await next();
    for (const [name, value] of headers) context.header(name, value);
  });
  app.use(
    serveStatic({
      root: directory,
      onFound: (path, context) => {
        const hashed = /-[A-Z0-9_-]{8}\.\w+$/i.test(path);
        context.header('Cache-Control', hashed ? 'max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );
  app.get('*', serveStatic({ root: directory, path: 'index.html' }));
  return app;
}

function readHeaders(path: string): [string, string][] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('  '))
    .map((line) => {
      const separator = line.indexOf(':');
      return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
    });
}
