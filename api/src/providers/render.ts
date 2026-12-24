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

export async function countServices(token: string): Promise<number> {
  let count = 0;
  let cursor = '';
  for (let visited = 0; visited < MAX_PAGES; visited++) {
    const services = await read(
      await call(`${API}/services?limit=${PAGE_SIZE}&includePreviews=false${cursor}`, {
        headers: bearer(token),
      }),
      z.array(z.object({ cursor: z.string() })),
    );
    count += services.length;
    const last = services.at(-1);
    if (!last || services.length < PAGE_SIZE) break;
    cursor = `&cursor=${encodeURIComponent(last.cursor)}`;
  }
  return count;
}
