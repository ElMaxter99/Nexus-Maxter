import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { GitHubApp } from '../../src/providers/github';
import { SecretCipher } from '../../src/security/secret-cipher';
import { type Execute, quote } from '../wrangler';
import { SetupError } from './terminal';

const WAIT_MS = 15 * 60_000;
const STORE_ATTEMPTS = 4;

const createdApp = z.object({
  id: z.number(),
  slug: z.string(),
  client_id: z.string(),
  client_secret: z.string(),
  pem: z.string(),
  webhook_secret: z.string().nullish(),
});

export function appManifest(origin: string, redirectUrl: string) {
  const connection = `${origin}/connect/github`;
  return {
    url: origin,
    redirect_url: redirectUrl,
    callback_urls: [connection],
    setup_url: connection,
    setup_on_update: true,
    request_oauth_on_install: false,
    public: true,
    hook_attributes: { url: origin, active: false },
    default_permissions: {
      actions: 'write',
      contents: 'write',
      deployments: 'write',
      pull_requests: 'write',
      secrets: 'write',
      workflows: 'write',
      administration: 'read',
      checks: 'read',
      statuses: 'read',
      metadata: 'read',
      members: 'read',
    },
  };
}

/** GitHub only accepts the manifest from a form, and gives the code back to this computer. */
export async function createGitHubApp(
  origin: string,
  open: (url: string) => void,
): Promise<GitHubApp> {
  const state = randomBytes(24).toString('hex');
  let resolve: (code: string) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const received = new Promise<string>((onCode, onError) => {
    resolve = onCode;
    reject = onError;
  });
  const server = createServer((request, response) => {
    const { port } = server.address() as AddressInfo;
    const url = new URL(request.url ?? '/', 'http://localhost');
    const code = url.searchParams.get('code');
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Another site could point its own domain here to read the state.
    if (request.headers.host !== `localhost:${port}`) {
      response.writeHead(404).end();
    } else if (url.pathname === '/') {
      response.end(form(appManifest(origin, `http://localhost:${port}/created`), state));
    } else if (url.pathname === '/created' && code && url.searchParams.get('state') === state) {
      response.end('<p>Listo. Vuelve a la terminal.</p>');
      resolve(code);
    } else {
      response.writeHead(404).end();
    }
  });
  const timer = setTimeout(
    () => reject(new SetupError('Nadie ha creado la GitHub App en 15 minutos.')),
    WAIT_MS,
  );
  try {
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    open(`http://localhost:${(server.address() as AddressInfo).port}/`);
    return await exchange(await received);
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

/** GitHub gives the keys of the App only once, so a passing failure must not lose them. */
export async function storeGitHubApp(
  execute: Execute,
  credentialsKey: string,
  app: GitHubApp,
  retryAfterMs = 3000,
) {
  const cipher = await SecretCipher.fromBase64Key(credentialsKey);
  const encrypted = await cipher.encrypt(JSON.stringify(app), { use: 'githubIntegration' });
  const statement = `insert into integrations (provider, encrypted_configuration, updated_at)
     values ('github', ${quote(encrypted)}, ${Date.now()}) on conflict do nothing`;
  for (let attempt = 1; ; attempt++) {
    try {
      execute(statement);
      return;
    } catch (error) {
      if (attempt === STORE_ATTEMPTS) throw error;
      await sleep(retryAfterMs);
    }
  }
}

async function exchange(code: string): Promise<GitHubApp> {
  const response = await fetch(
    `https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`,
    { method: 'POST', headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'nexus' } },
  );
  if (!response.ok) throw new SetupError(`GitHub no entrega la App: responde ${response.status}.`);
  const app = createdApp.parse(await response.json());
  return {
    appId: String(app.id),
    slug: app.slug,
    clientId: app.client_id,
    clientSecret: app.client_secret,
    privateKey: app.pem,
    webhookSecret: app.webhook_secret ?? randomBytes(32).toString('hex'),
  };
}

function form(manifest: ReturnType<typeof appManifest>, state: string) {
  const value = JSON.stringify(manifest).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return `<!doctype html><title>Nexus</title>
<form action="https://github.com/settings/apps/new?state=${state}" method="post">
<input type="hidden" name="manifest" value="${value}"><button>Continuar en GitHub</button></form>
<script>document.forms[0].submit()</script>`;
}
