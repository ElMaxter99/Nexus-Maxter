import { z } from 'zod';
import { Problem } from '../http/problem';
import { bearer, call, read } from './request';

const API = 'https://api.render.com/v1';
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export async function accountName(token: string): Promise<string> {
  const owners = await read(
    await call(`${API}/owners?limit=1`, { headers: bearer(token) }),
    z.array(z.object({ owner: z.object({ name: z.string() }) })),
  );
  const [first] = owners;
  if (!first) throw new Problem('providerRejected', { reason: 'permissions' });
  return first.owner.name;
}

const service = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  repo: z.string().optional(),
  branch: z.string().optional(),
  serviceDetails: z.object({ url: z.string().optional() }).optional(),
});

export type RenderService = {
  id: string;
  name: string;
  repository: string | null;
  branch: string | null;
  url: string | null;
};

function describeService(found: z.infer<typeof service>): RenderService {
  const [, repository] =
    /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(found.repo ?? '') ?? [];
  return {
    id: found.id,
    name: found.name,
    repository: repository ?? null,
    branch: found.branch ?? null,
    url: found.serviceDetails?.url ?? null,
  };
}

export async function listServices(token: string): Promise<RenderService[]> {
  const found: RenderService[] = [];
  let cursor = '';
  for (let visited = 0; visited < MAX_PAGES; visited++) {
    const page = await read(
      await call(`${API}/services?limit=${PAGE_SIZE}&includePreviews=false${cursor}`, {
        headers: bearer(token),
      }),
      z.array(z.object({ cursor: z.string(), service })),
    );
    found.push(...page.map((entry) => describeService(entry.service)));
    const last = page.at(-1);
    if (!last || page.length < PAGE_SIZE) break;
    cursor = `&cursor=${encodeURIComponent(last.cursor)}`;
  }
  return found;
}

export async function readService(token: string, id: string): Promise<RenderService> {
  const response = await call(`${API}/services/${encodeURIComponent(id)}`, {
    headers: bearer(token),
  });
  return describeService(await read(response, service));
}

export async function listDeploys(token: string, serviceId: string) {
  const page = await read(
    await call(`${API}/services/${encodeURIComponent(serviceId)}/deploys?limit=30`, {
      headers: bearer(token),
    }),
    z.array(
      z.object({
        deploy: z.object({
          id: z.string(),
          status: z.string(),
          createdAt: z.string(),
          commit: z.object({ id: z.string(), message: z.string().optional() }).nullish(),
        }),
      }),
    ),
  );
  return page.map(({ deploy }) => deploy);
}
