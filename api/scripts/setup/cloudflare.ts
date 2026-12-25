import { z } from 'zod';
import { d1Executor, runWrangler, wrangler } from '../wrangler';
import { SetupError } from './terminal';

const API = process.env['CLOUDFLARE_API_BASE_URL'] ?? 'https://api.cloudflare.com/client/v4';
const TOKEN_PERMISSIONS = [
  { key: 'workers_scripts', type: 'edit' },
  { key: 'd1', type: 'edit' },
];
const NO_SUBDOMAIN = 10007;

export const TOKEN_URL = `https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=${encodeURIComponent(JSON.stringify(TOKEN_PERMISSIONS))}&name=Nexus`;

const envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).default([]),
  result: z.unknown(),
});

export type CloudflareAccount = { id: string; name: string };

export function listAccounts(): CloudflareAccount[] | undefined {
  const { status, stdout } = runWrangler(['whoami', '--json']);
  return status === 0 ? JSON.parse(stdout).accounts : undefined;
}

export function logIn() {
  if (runWrangler(['login'], { interactive: true }).status !== 0) {
    throw new SetupError('No se ha podido entrar en Cloudflare.');
  }
}

async function call(token: string, path: string, body?: unknown) {
  const response = await fetch(`${API}${path}`, {
    method: body ? 'PUT' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return envelope.parse(await response.json());
}

const sessionToken = () => JSON.parse(wrangler(['auth', 'token', '--json'])).token as string;

export async function readSubdomain(accountId: string): Promise<string | undefined> {
  const answer = await call(sessionToken(), `/accounts/${accountId}/workers/subdomain`);
  if (answer.success) {
    return (
      z.object({ subdomain: z.string().nullable() }).parse(answer.result).subdomain ?? undefined
    );
  }
  if (answer.errors.some(({ code }) => code === NO_SUBDOMAIN)) return undefined;
  throw new SetupError(`Cloudflare no da el subdominio: ${answer.errors[0]?.message}`);
}

/** Gives back the reason when Cloudflare does not accept the name. */
export async function createSubdomain(accountId: string, subdomain: string) {
  const path = `/accounts/${accountId}/workers/subdomain`;
  const { success, errors } = await call(sessionToken(), path, { subdomain });
  return success ? undefined : (errors[0]?.message ?? 'nombre no disponible');
}

export async function acceptsToken(accountId: string, token: string): Promise<boolean> {
  const answers = await Promise.all([
    call(token, `/accounts/${accountId}/d1/database`),
    call(token, `/accounts/${accountId}/workers/scripts`),
  ]);
  return answers.every(({ success }) => success);
}

export function hasDatabase(): boolean {
  const databases = JSON.parse(wrangler(['d1', 'list', '--json'])) as { name: string }[];
  return databases.some(({ name }) => name === 'nexus');
}

export function createDatabase() {
  wrangler(['d1', 'create', 'nexus', '--location', 'weur', '--no-update-config']);
}

export function listSecrets(): string[] {
  const { status, stdout, stderr } = runWrangler(['secret', 'list', '--format', 'json']);
  if (status === 0) return (JSON.parse(stdout) as { name: string }[]).map(({ name }) => name);
  if (/not found|does not exist|10007/i.test(stderr + stdout)) return [];
  throw new Error(stderr || stdout);
}

export function saveSecret(name: string, value: string) {
  wrangler(['secret', 'put', name], value);
}

export type Installation = {
  superadmin: { username: string; email: string | null; active: boolean } | undefined;
  hasUser: boolean;
  githubConfigured: boolean;
};

export function readInstallation(): Installation {
  const execute = d1Executor(true);
  const tables = execute(
    "select name from sqlite_master where type = 'table' and name in ('users', 'integrations')",
  );
  if (tables.length < 2) {
    return { superadmin: undefined, hasUser: false, githubConfigured: false };
  }
  const [user] = execute(
    "select username, email, status from users where role = 'superadmin' order by status = 'invited', created_at limit 1",
  );
  const others = execute("select id from users where role = 'user' limit 1");
  const integrations = execute("select provider from integrations where provider = 'github'");
  return {
    superadmin: user && {
      username: String(user['username']),
      email: user['email'] ? String(user['email']) : null,
      active: user['status'] !== 'invited',
    },
    hasUser: others.length > 0,
    githubConfigured: integrations.length > 0,
  };
}
