import { z } from 'zod';
import { Problem } from '../http/problem';
import { basic, bearer, call, read } from './request';

const API = 'https://api.vercel.com';
const MAX_PAGES = 10;

export type VercelIntegration = { slug: string; clientId: string; clientSecret: string };

export type VercelCredential =
  | { method: 'integration'; installationId: string; teamId: string | null }
  | { method: 'token'; token: string; teamId: string | null };

export const installationUrl = ({ slug }: VercelIntegration, state: string) =>
  `https://vercel.com/integrations/${slug}/new?${new URLSearchParams({ state })}`;

export async function exchangeCode(
  integration: VercelIntegration,
  code: string,
  redirect: string,
): Promise<VercelCredential> {
  const response = await requestToken({
    client_id: integration.clientId,
    client_secret: integration.clientSecret,
    code,
    redirect_uri: redirect,
  });
  if (response.status === 400) {
    const reason = await errorOf(response);
    if (reason === 'invalid_client' || reason === 'unauthorized_client') {
      throw new Problem('providerRejected', { reason: 'integration' });
    }
    throw new Problem('authorizationExpired');
  }
  const { installation_id, team_id } = await read(
    response,
    z.object({ installation_id: z.string(), team_id: z.string().nullish() }),
  );
  return { method: 'integration', installationId: installation_id, teamId: team_id ?? null };
}

export async function accessToken(
  integration: VercelIntegration | undefined,
  credential: VercelCredential,
): Promise<string> {
  if (credential.method === 'token') return credential.token;
  if (!integration) throw new Problem('integrationNotConfigured');
  const response = await requestInstallationToken(integration, credential.installationId);
  if (response.status === 400) throw new Problem('providerRejected', { reason: 'credentials' });
  return (await read(response, z.object({ access_token: z.string() }))).access_token;
}

export async function verifyIntegration(integration: VercelIntegration) {
  const response = await requestInstallationToken(integration, 'icfg_nexuscheck');
  const error = await errorOf(response);
  if (error === 'invalid_grant') return;
  if (error === 'invalid_client') {
    throw new Problem('providerRejected', { reason: 'clientSecret' });
  }
  if (error === 'unauthorized_client') {
    throw new Problem('providerRejected', { reason: 'clientId' });
  }
  throw new Problem('providerRejected', {
    reason: response.status === 429 ? 'quota' : 'unreachable',
  });
}

export async function describeToken(
  token: string,
): Promise<{ account: string; credential: VercelCredential }> {
  const { user } = await read(
    await get('/v2/user', token, null),
    z.object({ user: z.object({ username: z.string(), defaultTeamId: z.string().nullish() }) }),
  );
  const { teams } = await read(
    await get('/v2/teams?limit=100', token, null),
    z.object({ teams: z.array(z.object({ id: z.string(), slug: z.string() })) }),
  );
  const team = teams.find(({ id }) => id === user.defaultTeamId) ?? teams[0];
  return {
    account: team?.slug ?? user.username,
    credential: { method: 'token', token, teamId: team?.id ?? null },
  };
}

export async function accountName(token: string, teamId: string | null): Promise<string> {
  if (teamId) {
    const team = await get(`/v2/teams/${encodeURIComponent(teamId)}`, token, null);
    return (await read(team, z.object({ slug: z.string() }))).slug;
  }
  const user = z.object({ user: z.object({ username: z.string() }) });
  return (await read(await get('/v2/user', token, null), user)).user.username;
}

export async function countProjects(token: string, teamId: string | null): Promise<number> {
  const page = z.object({
    projects: z.array(z.unknown()),
    pagination: z.object({ next: z.union([z.string(), z.number()]).nullish() }),
  });
  let count = 0;
  let from = '';
  for (let visited = 0; visited < MAX_PAGES; visited++) {
    const { projects, pagination } = await read(
      await get(`/v10/projects?limit=100${from}`, token, teamId),
      page,
    );
    count += projects.length;
    if (!pagination.next) break;
    from = `&from=${encodeURIComponent(pagination.next)}`;
  }
  return count;
}

export async function uninstall(token: string, installationId: string, teamId: string | null) {
  await call(withTeam(`/v1/integrations/configuration/${installationId}`, teamId), {
    method: 'DELETE',
    headers: bearer(token),
  });
}

const get = (path: string, token: string, teamId: string | null) =>
  call(withTeam(path, teamId), { headers: bearer(token) });

function withTeam(path: string, teamId: string | null) {
  const url = new URL(path, API);
  if (teamId) url.searchParams.set('teamId', teamId);
  return url.href;
}

async function errorOf(response: Response) {
  const body = await response.json().catch(() => undefined);
  return z.object({ error: z.string() }).safeParse(body).data?.error;
}

const requestInstallationToken = (integration: VercelIntegration, installationId: string) =>
  requestToken(
    { grant_type: 'client_credentials', installation_id: installationId },
    basic(integration.clientId, integration.clientSecret),
  );

const requestToken = (parameters: Record<string, string>, headers: HeadersInit = {}) =>
  call(`${API}/v2/oauth/access_token`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(parameters),
  });
