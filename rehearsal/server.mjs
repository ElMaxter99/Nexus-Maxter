// Fake Cloudflare API + OAuth. Args: state dir. Prints port.
import { createServer } from 'node:http';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const [dir, api] = process.argv.slice(2);
const Sqlite = createRequire(join(api, 'package.json'))('better-sqlite3');
const file = join(dir, 'cloudflare.json');
const load = () => existsSync(file) ? JSON.parse(readFileSync(file)) : { subdomain: null, database: false, secrets: {} };
const save = (s) => writeFileSync(file, JSON.stringify(s));
const ok = (result, extra = {}) => ({ success: true, errors: [], messages: [], result, result_info: { page: 1, per_page: 50, count: 1, total_count: 1 }, ...extra });
const bad = (status, code, message) => ({ status, success: false, errors: [{ code, message }], messages: [], result: null });
const UUID = '11111111-2222-3333-4444-555555555555';
function split(sql) { return [sql]; }
createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c.toString('latin1');
  const url = new URL(req.url, 'http://x'); const p = url.pathname; const m = req.method;
  const s = load(); let out;
  const mutation = m !== 'GET' && !(p.endsWith('/query') && /"sql":"\s*select/i.test(body));
  const label = `cf ${m} ${p.replace(/accounts\/[^/]+/, 'A')}` + (p.endsWith('/query') ? ` ${JSON.parse(body).sql.trim().slice(0, 32).replace(/\s+/g, ' ')}` : '');
  const failFile = join(dir, 'fail');
  let fail = false;
  if (mutation || process.env.LOG_ALL) appendFileSync(join(dir, 'calls'), label + '\n');
  if (mutation && existsSync(failFile)) { const n = Number(readFileSync(failFile)); if (n === 1) fail = true; if (n > 0) writeFileSync(failFile, String(n - 1)); }
  if (fail) out = bad(400, 9999, 'injected failure');
  else if (p === '/oauth2/token') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ access_token: 'oauth', refresh_token: 'refresh', expires_in: 86400, scope: 'account:read user:read workers:write d1:write offline_access' })); }
  else if (p === '/user') out = ok({ id: 'u', email: 'demo@example.com' });
  else if (p === '/user/tokens/verify') out = ok({ id: 't', status: 'active' });
  else if (p === '/accounts') out = ok([{ id: 'acc1', name: 'Demo' }]);
  else if (p === '/memberships') out = ok([{ id: 'm', account: { id: 'acc1', name: 'Demo' }, roles: [] }]);
  else if (p.endsWith('/workers/subdomain')) {
    if (m === 'PUT') { const { subdomain } = JSON.parse(body); if (subdomain === 'cogido') out = bad(409, 10036, 'taken'); else { s.subdomain = subdomain; save(s); out = ok({ subdomain }); } }
    else out = s.subdomain ? ok({ subdomain: s.subdomain }) : bad(404, 10007, 'no subdomain');
  } else if (p.endsWith('/d1/database')) {
    if (m === 'POST') { s.database = true; save(s); new Sqlite(join(dir, 'd1.sqlite')).close(); out = ok({ uuid: UUID, name: 'nexus' }); }
    else out = ok(s.database ? [{ uuid: UUID, name: 'nexus', version: 'production', created_at: new Date().toISOString() }] : []);
  } else if ((p.endsWith(`/d1/database/${UUID}`) || p.endsWith("/d1/database/nexus"))) out = ok({ uuid: UUID, name: 'nexus', version: 'production' });
  else if (p.endsWith('/query')) {
    const { sql } = JSON.parse(Buffer.from(body, 'latin1').toString('utf8')); const db = new Sqlite(join(dir, 'd1.sqlite'));
    try { db.pragma('foreign_keys=ON'); const st = db.prepare(sql); let results = []; if (st.reader) results = st.all(); else st.run(); out = ok([{ results, success: true, meta: { duration: 1 } }]); }
    catch (e) { out = bad(400, 7500, e.message); } finally { db.close(); }
  } else if (p.endsWith('/workers/scripts/nexus/secrets')) {
    if (m === 'PUT') { if (!s.script) out = bad(404, 10007, 'This Worker does not exist on your account.'); else { const { name, text } = JSON.parse(body); s.secrets[name] = text; save(s); out = ok({ name, type: 'secret_text' }); } }
    else out = s.script ? ok(Object.keys(s.secrets).map((name) => ({ name, type: 'secret_text' }))) : bad(404, 10007, 'This Worker does not exist on your account.');
  } else if (p.endsWith('/workers/scripts/nexus') && m === 'PUT') { s.script = true; save(s); out = ok({ id: 'nexus' }); }
  else if (p.endsWith('/workers/scripts')) out = ok(s.script ? [{ id: 'nexus' }] : []);
  else if (p === '/oauth2/auth' || p === '/favicon.ico') out = ok({});
  else { appendFileSync(join(dir, 'unknown'), `${m} ${p} ${body.slice(0, 100)}\n`); out = bad(404, 10007, 'This Worker does not exist on your account.'); }
  const { status = 200, ...json } = out;
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
}).listen(0, '127.0.0.1', function () { console.log(this.address().port); });
