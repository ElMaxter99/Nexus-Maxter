import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const dir = process.env.REHEARSAL_DIR, api = process.env.REHEARSAL_API;
const file = join(dir, 'github.json');
const s = existsSync(file) ? JSON.parse(readFileSync(file)) : { loggedIn: false, env: false, policies: [], secrets: {}, vars: {}, runs: [] };
const save = () => writeFileSync(file, JSON.stringify(s));
const a = process.argv.slice(2); const cmd = a.join(' ');
const stdin = () => readFileSync(0, 'utf8');
const out = (v) => { console.log(JSON.stringify(v)); process.exit(0); };
const miss = () => { console.error('gh: Not Found (HTTP 404)'); process.exit(1); };
const mutation = !['--version', 'auth token'].includes(cmd) && !(a[0] === 'api' && !a.includes('--method')) && !(a[1] === 'watch');
if (mutation) {
  appendFileSync(join(dir, 'calls'), `gh ${a.slice(0, 4).join(' ')}\n`);
  const f = join(dir, 'fail');
  if (existsSync(f)) { const n = Number(readFileSync(f)); if (n > 0) writeFileSync(f, String(n - 1)); if (n === 1) { console.error('injected failure'); process.exit(1); } }
}
if (cmd === '--version') { console.log('gh 2'); process.exit(0); }
if (cmd === 'auth token') process.exit(s.loggedIn ? 0 : 1);
if (a[0] === 'auth' && a[1] === 'login') { s.loggedIn = true; save(); process.exit(0); }
const R = 'repos/[^/]+/[^/]+';
if (a[0] === 'api' && a.includes('--method')) {
  if (a.includes('PUT')) { JSON.parse(stdin()); s.env = true; }
  else s.policies.push({ name: a.at(-1).split('=')[1] });
  save(); process.exit(0);
}
if (a[0] === 'api') {
  const p = a[1].split('?')[0].replace(new RegExp(`^${R}`), '');
  if (p === '') out({ permissions: { admin: true } });
  if (p === '/environments/production') s.env ? out({ deployment_branch_policy: { custom_branch_policies: true } }) : miss();
  if (p.endsWith('/deployment-branch-policies')) out({ branch_policies: s.policies });
  if (p.endsWith('/production/secrets')) s.env ? out({ secrets: Object.keys(s.secrets).map((name) => ({ name })) }) : miss();
  if (p.endsWith('/variables/NEXUS_URL')) s.vars.NEXUS_URL ? out({ value: s.vars.NEXUS_URL }) : miss();
  if (p.startsWith('/commits/')) out({ sha: 'abc' });
  if (p.includes('/ci.yml/runs')) out({ total_count: 1 });
  if (p.includes('/deploy.yml/runs')) out({ workflow_runs: s.runs.slice(-1) });
  miss();
}
if (a[0] === 'secret') { s.secrets[a[2]] = stdin(); save(); process.exit(0); }
if (a[0] === 'variable') { s.vars[a[2]] = a.at(-1); save(); process.exit(0); }
if (a[0] === 'workflow') { s.runs.push({ id: s.runs.length + 1, status: 'in_progress', conclusion: null, head_branch: 'master', head_sha: process.env.OLD_RUN ? 'old' : 'abc', html_url: 'https://github.com/x/runs' }); save(); process.exit(0); }
if (a[0] === 'run') {
  const run = s.runs.find((r) => r.id === Number(a[2]));
  if (existsSync(join(dir, 'drop-watch')) && !s.dropped) { s.dropped = true; save(); process.exit(1); }
  run.status = 'completed'; save();
  if (existsSync(join(dir, 'bad-deploy')) || s.secrets.CLOUDFLARE_API_TOKEN === 'readonly') { run.conclusion = 'failure'; save(); process.exit(1); }
  const Sqlite = createRequire(join(api, 'package.json'))('better-sqlite3');
  const db = new Sqlite(join(dir, 'd1.sqlite'));
  if (!db.prepare("select 1 from sqlite_master where name='users'").get())
    for (const f of readdirSync(join(api, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) db.exec(readFileSync(join(api, 'migrations', f), 'utf8'));
  db.close(); s.deployed = true; save(); process.exit(0);
}
console.error('unknown gh', cmd); process.exit(9);
