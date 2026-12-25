// node run.mjs <repo> [--npm] [--fail k] [--token readonly] : first run then rerun; prints verdict
import pty from 'node-pty';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const repo = resolve(process.argv[2]), api = join(repo, 'api'), opt = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
const dir = mkdtempSync(join(tmpdir(), 'nexus-rehearsal-')), home = join(dir, 'home'); mkdirSync(home);
if (opt('--seed')) cpSync(opt('--seed'), home, { recursive: true });
const server = spawn(process.execPath, [join(import.meta.dirname, 'server.mjs'), dir, api], { stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((r) => server.stdout.once('data', (d) => r(String(d).trim())));
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, 'c'), APPDATA: join(home, 'a'), REHEARSAL_DIR: dir, REHEARSAL_API: api,
  CLOUDFLARE_API_BASE_URL: base, WRANGLER_AUTH_URL: `${base}/oauth2/auth`, WRANGLER_TOKEN_URL: `${base}/oauth2/token`, WRANGLER_LOG_SANITIZE: 'false',
  NO_PROXY: '127.0.0.1,localhost', NODE_OPTIONS: `--import ${pathToFileURL(join(import.meta.dirname, 'preload.mjs'))}` };
for (const k of ['CI', 'GITHUB_ACTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) delete env[k];
if (opt('--npm-cache')) env.npm_config_cache = opt('--npm-cache');
let token = opt('--token') ?? 'deploy-token';
const answers = [[/Cambiar el token de Cloudflare\? \(s\/n\): $/, () => 's'],
  [/Subdominio de workers\.dev: $/, () => 'maxter-demo'], [/Las has guardado\? \(s\/n\): $/, () => 's'], [/no se ver.\): $/, () => token],
  [/Desplegar Nexus ahora\? \(s\/n\): $/, () => 's'], [/GitHub App de Nexus\? \(s\/n\): $/, () => 's'], [/Nombre del superadmin: $/, () => 'root'], [/Correo del superadmin.*: $/, () => process.argv.includes('--mail') ? 'root@example.com' : ''],
  [/usuario de diario\? \(s\/n\): $/, () => 's'], [/Nombre del usuario: $/, () => 'ana'], [/Correo del usuario.*: $/, () => 'ana@example.com'], [/Has entrado\? \(s\/n\): $/, () => 's'],
];
const clean = (t) => t.replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b\[(\d*)C/g, (_, n) => ' '.repeat(Number(n || 1))).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b./g, '');
function session(args, file, { interruptAt } = {}) {
  return new Promise((done) => {
    const t = pty.spawn(file, args, { cwd: repo, env, cols: 200, rows: 50, useConptyDll: process.argv.includes('--conpty-dll') });
    let all = '', seen = 0, called = false, timer;
    const kill = setTimeout(() => { all += '\n<<TIMEOUT>>'; t.kill(); }, 200000);
    const look = () => {
      const text = clean(all);
      const link = text.slice(seen).match(/http:\/\/127\.0\.0\.1:\d+\/oauth2\/auth\S+/)?.[0];
      if (link && !called) { called = true; const u = new URL(link); setTimeout(() => fetch(`${u.searchParams.get('redirect_uri')}?code=x&state=${u.searchParams.get('state')}`).catch((e) => { all += `\n<<callback ${e}>>`; }), 500); }
      const tail = text.slice(seen).replace(/[\r\n]+$/, '').trimEnd() + ' ';
      for (const [q, a] of answers) if (q.test(tail)) {
        seen = text.length;
        if (interruptAt && interruptAt.test(tail)) { t.write('\x03'); return; }
        t.write(a() + '\r'); return;
      }
    };
    t.onData((d) => { all += d; clearTimeout(timer); timer = setTimeout(look, 250); });
    t.onExit(({ exitCode }) => { clearTimeout(kill); clearTimeout(timer); done({ code: exitCode, text: clean(all) }); });
  });
}
const direct = [['--import', 'tsx', join(api, 'scripts/setup/index.ts')], process.execPath];
const viaNpm = process.platform === 'win32' ? [['/d', '/s', '/c', 'npm run setup'], 'cmd.exe'] : [['run', 'setup'], 'npm'];
const log = (n, r) => { writeFileSync(join(dir, `${n}.log`), r.text); return r; };
if (opt('--fail')) writeFileSync(join(dir, 'fail'), opt('--fail'));
if (opt('--drop-watch')) writeFileSync(join(dir, 'drop-watch'), '');
const int = opt('--interrupt') && new RegExp(opt('--interrupt'));
const first = log('first', await session(...(process.argv.includes('--npm') ? viaNpm : direct), { interruptAt: int }));
token = 'deploy-token';
const again = opt('--fail') || int || opt('--token') || opt('--drop-watch') ? log('second', await session(...direct)) : undefined;
const checked = log('check', await session([...direct[0], '--check'], direct[1]));
const cf = JSON.parse(readFileSync(join(dir, 'cloudflare.json'))), gh = JSON.parse(readFileSync(join(dir, 'github.json')));
const problems = [];
const last = again ?? first;
if (last.code === 0 && (checked.code !== 0 || !/Siguiente paso: Superadmin/.test(checked.text))) problems.push(`check: ${checked.text}`);
if (last.code !== 0) problems.push(`exit ${last.code}: ${last.text.split('✗')[1]?.trim().slice(0, 250) ?? last.text.slice(-200)}`);
else {
  const shown = (name) => [...(first.text + (again?.text ?? '')).matchAll(new RegExp(`${name}\\s+([A-Za-z0-9+/]{43}=)`, 'g'))].at(-1)?.[1];
  for (const k of ['CREDENTIALS_KEY', 'ACCESS_KEY']) if (!cf.secrets[k] || shown(k) !== cf.secrets[k]) problems.push(`${k} shown != stored`);
  if (cf.secrets.APP_ORIGIN !== 'https://nexus.maxter-demo.workers.dev') problems.push(`APP_ORIGIN ${cf.secrets.APP_ORIGIN}`);
  if (gh.vars.NEXUS_URL !== cf.secrets.APP_ORIGIN) problems.push('NEXUS_URL');
  if (gh.secrets.CLOUDFLARE_API_TOKEN !== 'deploy-token' || gh.secrets.CLOUDFLARE_ACCOUNT_ID !== 'acc1') problems.push(`gh secrets ${JSON.stringify(gh.secrets)}`);
  if (gh.policies.length !== 1) problems.push('policies');
  const db = new (createRequire(join(api, 'package.json'))('better-sqlite3'))(join(dir, 'd1.sqlite'));
  const users = db.prepare('select id, username, role from users order by username').all();
  if (users.map((u) => u.username).join() !== 'ana,root') problems.push(`users ${users.map((u) => u.username)}`);
  const row = db.prepare('select encrypted_configuration c from integrations').get();
  try { const [, iv, data] = row.c.split('.'); const b = (x) => Buffer.from(x, 'base64');
    const key = await crypto.subtle.importKey('raw', b(cf.secrets.CREDENTIALS_KEY), 'AES-GCM', false, ['decrypt']);
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b(iv), additionalData: new TextEncoder().encode(JSON.stringify(['use', 'githubIntegration', ''])) }, key, b(data));
  } catch (e) { problems.push(`App does not open: ${e}`); }
  const code = [...last.text.matchAll(/el c.digo (\d{6})/g)].at(-1)?.[1]; const root = users.find((u) => u.username === 'root');
  const key = await crypto.subtle.importKey('raw', Buffer.from(cf.secrets.ACCESS_KEY, 'base64'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const hash = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(JSON.stringify(['code', root?.id, 'access', code])))).toString('base64');
  if (db.prepare('select code_hash h from one_time_codes').get()?.h !== hash) problems.push('code does not open');
  db.close();
}
const apps = (existsSync(join(dir, 'opened')) ? readFileSync(join(dir, 'opened'), 'utf8') : '').split('\n').filter((l) => l.startsWith('http://localhost')).length;
if (apps > 1) problems.push(`GitHub Apps created: ${apps}`);
if (gh.runs.length > 1) problems.push(`deployments launched: ${gh.runs.length}`);
if (existsSync(join(dir, 'unknown'))) problems.push(`unknown: ${readFileSync(join(dir, 'unknown'), 'utf8').slice(0, 400)}`);
const failed = opt('--fail') && readFileSync(join(dir, 'calls'), 'utf8').split('\n')[opt('--fail') - 1];
console.log(JSON.stringify({ platform: process.platform, scenario: failed || process.argv.slice(3).join(' ') || 'first time', firstExit: first.code, lastExit: last.code, problems, dir }, null, 1));
if (problems.length) console.log(last.text.replace(/(\r?\n\s*)+/g, '\n').slice(-3000), '\nERRORS\n', readFileSync(join(dir, 'errors'), 'utf8'), '\nCALLS\n', readFileSync(join(dir, 'calls'), 'utf8'));
server.kill(); process.exit(problems.length ? 1 : 0);
