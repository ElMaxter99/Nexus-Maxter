import { z } from 'zod';
import { Problem } from '../http/problem';
import { signAppToken } from '../security/app-token';
import { basic, bearer, call, read, rejection } from './request';

const API = 'https://api.github.com';
const LOGIN = 'https://github.com/login/oauth';
const HEADERS = {
  accept: 'application/vnd.github+json',
  'user-agent': 'Nexus',
  'x-github-api-version': '2022-11-28',
};

export type GitHubApp = {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  webhookSecret: string;
};

export type Installation = { id: number; account: string; kind: 'personal' | 'organization' };

const user = z.object({ id: z.number(), login: z.string() });
const installationPage = z.object({
  installations: z.array(
    z.object({
      id: z.number(),
      account: z.object({ id: z.number(), login: z.string(), type: z.string() }).nullable(),
    }),
  ),
});

export function authorizationUrl(
  app: GitHubApp,
  { state, challenge, redirect }: { state: string; challenge: string; redirect: string },
) {
  return `${LOGIN}/authorize?${new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: redirect,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`;
}

export const installationUrl = ({ slug }: GitHubApp) =>
  `https://github.com/apps/${slug}/installations/new`;

export async function exchangeCode(
  app: Pick<GitHubApp, 'clientId' | 'clientSecret'>,
  parameters: { code: string; code_verifier?: string; redirect_uri?: string },
) {
  const response = await call(`${LOGIN}/access_token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'user-agent': HEADERS['user-agent'] },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      ...parameters,
    }),
  });
  return read(
    response,
    z.object({ access_token: z.string().optional(), error: z.string().optional() }),
  );
}

export async function readUser(token: string) {
  return read(await call(`${API}/user`, { headers: { ...HEADERS, ...bearer(token) } }), user);
}

export async function ownInstallations(
  token: string,
  owner: z.infer<typeof user>,
): Promise<Installation[]> {
  const headers = { ...HEADERS, ...bearer(token) };
  const { installations } = await read(
    await call(`${API}/user/installations?per_page=100`, { headers }),
    installationPage,
  );
  const owned = await Promise.all(
    installations.map(async ({ id, account }): Promise<Installation | null> => {
      if (!account) return null;
      if (account.id === owner.id) return { id, account: account.login, kind: 'personal' };
      if (account.type !== 'Organization') return null;
      const administers = await isAdministrator(headers, account.login);
      return administers ? { id, account: account.login, kind: 'organization' } : null;
    }),
  );
  return owned.filter((installation) => installation !== null);
}

async function isAdministrator(headers: Record<string, string>, organization: string) {
  const response = await call(`${API}/user/memberships/orgs/${encodeURIComponent(organization)}`, {
    headers,
  });
  if (response.status === 404) return false;
  const membership = await read(response, z.object({ role: z.string(), state: z.string() }));
  return membership.role === 'admin' && membership.state === 'active';
}

export async function revokeUserToken(app: GitHubApp, token: string) {
  await call(`${API}/applications/${app.clientId}/token`, {
    method: 'DELETE',
    headers: { ...HEADERS, ...basic(app.clientId, app.clientSecret) },
    body: JSON.stringify({ access_token: token }),
  });
}

export async function countRepositories(app: GitHubApp, { id }: Installation, now: Date) {
  const issued = await call(`${API}/app/installations/${id}/access_tokens`, {
    method: 'POST',
    headers: { ...HEADERS, ...bearer(await signAppToken(app.appId, app.privateKey, now)) },
    body: JSON.stringify({ permissions: { metadata: 'read' } }),
  });
  if (issued.status === 404) return null;
  const { token } = await read(issued, z.object({ token: z.string() }));
  const page = await read(
    await call(`${API}/installation/repositories?per_page=1`, {
      headers: { ...HEADERS, ...bearer(token) },
    }),
    z.object({ total_count: z.number() }),
  );
  return page.total_count;
}

export async function verifyApp(app: Omit<GitHubApp, 'slug'>, now: Date): Promise<string> {
  const appToken = await signAppToken(app.appId, app.privateKey, now).catch(() => {
    throw new Problem('providerRejected', { reason: 'privateKey' });
  });
  const [response, exchange] = await Promise.all([
    call(`${API}/app`, { headers: { ...HEADERS, ...bearer(appToken) } }),
    exchangeCode(app, { code: 'nexus-check' }),
  ]);
  if (response.status === 401) throw new Problem('providerRejected', { reason: 'privateKey' });
  if (response.status === 404) throw new Problem('providerRejected', { reason: 'appId' });
  if (!response.ok) throw rejection(response);
  const { slug, client_id } = await read(
    response,
    z.object({ slug: z.string(), client_id: z.string() }),
  );
  if (client_id !== app.clientId) throw new Problem('providerRejected', { reason: 'clientId' });
  if (exchange.error !== 'bad_verification_code') {
    throw new Problem('providerRejected', { reason: 'clientSecret' });
  }
  return slug;
}
