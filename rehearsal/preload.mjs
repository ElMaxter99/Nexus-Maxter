import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.env.REHEARSAL_DIR;
if (dir) {
  const { spawnSync, spawn } = cp;
  cp.spawnSync = (c, a, o) => c === 'gh' ? spawnSync(process.execPath, [join(import.meta.dirname, 'fake-gh.mjs'), ...a], { ...o, env: { ...process.env, NODE_OPTIONS: '' } }) : spawnSync(c, a, o);
  cp.spawn = (c, a, o) => {
    if (process.argv.join(' ').includes('setup') && ['open', 'rundll32', 'xdg-open'].includes(c)) {
      const url = a.at(-1); appendFileSync(join(dir, 'opened'), url + '\n');
      if (url.startsWith('http://localhost')) (async () => {
        const html = await (await realFetch(url)).text(); const state = html.match(/state=(\w+)/)[1];
        await realFetch(`${url}created?code=good&state=${state}`);
      })().catch((e) => appendFileSync(join(dir, 'unknown'), String(e.stack)));
      return { on() { return this; }, unref() {} };
    }
    return spawn(c, a, o);
  };
  if (process.argv[1]?.includes('setup')) {
    const error = console.error; console.error = (...x) => { appendFileSync(join(dir, 'errors'), x.join(' ') + '\n'); error(...x); };
    process.on('exit', (code) => appendFileSync(join(dir, 'errors'), `exit ${code}\n`));
  }
  syncBuiltinESMExports();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    const url = String(u?.url ?? u);
    if (url.includes('app-manifests')) return Response.json({ id: 7, slug: 'nexus-demo', client_id: 'c', client_secret: 's', pem: 'PEM', webhook_secret: null });
    if (url.includes('.workers.dev')) {
      const f = join(dir, 'github.json');
      if (existsSync(f) && JSON.parse(readFileSync(f)).deployed) return Response.json({ status: 'ok' });
      throw new TypeError('fetch failed');
    }
    return realFetch(u, o);
  };
}
