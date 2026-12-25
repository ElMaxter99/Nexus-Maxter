import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { accountEmail, accountName } from '../../src/admin/routes';
import { d1Executor } from '../wrangler';
import * as cloudflare from './cloudflare';
import * as github from './github';
import { createGitHubApp, storeGitHubApp } from './github-app';
import { ask, confirm, done, openBrowser, pending, SetupError, say, showOnce } from './terminal';

const KEYS = ['CREDENTIALS_KEY', 'ACCESS_KEY'] as const;
const SUBDOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
type Keys = Partial<Record<(typeof KEYS)[number], string>>;

async function setUp() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new SetupError(
      'Este comando muestra claves: ejecútalo tú en una terminal, no a través de un agente. Para ver qué falta: npm run setup:check',
    );
  }
  say('Nexus · Primera puesta en marcha\n');

  const repository = await enterGitHub();
  const accountId = await enterCloudflare();
  const address = await chooseAddress(accountId);

  if (!cloudflare.hasDatabase()) cloudflare.createDatabase();
  done('Base de datos');
  const before = cloudflare.readInstallation();

  const keys = await saveKeys(before, address);
  await allowDeployments(repository, accountId, address);
  await deploy(repository, address);
  if (!repository.readAddress()) repository.saveAddress(address);
  done('Aviso de caída');

  const installation = cloudflare.readInstallation();
  const { superadmin, githubConfigured } = installation;
  if (!githubConfigured) await addGitHubApp(address, keys.CREDENTIALS_KEY);
  else done('GitHub App');
  if (superadmin?.active) done('Superadmin');
  else await createAccounts(address, keys.ACCESS_KEY, installation);

  say(`\nNexus está en ${address}`);
  say('Falta configurar el correo en Nexus. La guía sigue en docs/setup.md#después-del-comando');
}

async function enterGitHub() {
  if (!github.isInstalled()) {
    throw new SetupError('Falta GitHub CLI. Instálalo desde https://cli.github.com y repite.');
  }
  if (!github.isLoggedIn()) github.logIn();
  const repository = new github.Repository(github.readRepository());
  if (!repository.isAdministrator()) {
    throw new SetupError(`Tu cuenta de GitHub no administra ${repository.name}.`);
  }
  done(`GitHub: ${repository.name}`);
  return repository;
}

async function enterCloudflare() {
  if (!cloudflare.listAccounts()) {
    say('\nSe abre Cloudflare para que entres o crees la cuenta gratuita.');
    cloudflare.logIn();
  }
  const account = await chooseAccount(cloudflare.listAccounts() ?? []);
  process.env['CLOUDFLARE_ACCOUNT_ID'] = account.id;
  done(`Cloudflare: ${account.name}`);
  return account.id;
}

async function chooseAccount(accounts: cloudflare.CloudflareAccount[]) {
  const chosen = accounts.find(({ id }) => id === process.env['CLOUDFLARE_ACCOUNT_ID']);
  if (chosen) return chosen;
  if (accounts.length === 0) throw new SetupError('Cloudflare no muestra ninguna cuenta.');
  if (accounts.length > 1) {
    say('\nCuentas de Cloudflare:');
    accounts.forEach(({ name }, index) => {
      say(`${index + 1}. ${name}`);
    });
  }
  let account = accounts.length === 1 ? accounts[0] : undefined;
  while (!account) account = accounts[Number(await ask('Número de la cuenta')) - 1];
  return account;
}

async function chooseAddress(accountId: string) {
  let subdomain = await cloudflare.readSubdomain(accountId);
  while (!subdomain) {
    const name = (await ask('Subdominio de workers.dev')).toLowerCase();
    if (!SUBDOMAIN.test(name)) continue;
    const problem = await cloudflare.createSubdomain(accountId, name);
    if (problem) say(`Cloudflare no lo acepta: ${problem}`);
    else subdomain = name;
  }
  const address = `https://nexus.${subdomain}.workers.dev`;
  done(`Dirección: ${address}`);
  return address;
}

/** Until the superadmin gets in, nothing depends on the keys and they can be replaced. */
async function saveKeys(installation: cloudflare.Installation, address: string): Promise<Keys> {
  const saved = cloudflare.listSecrets();
  const unused = !installation.superadmin?.active;
  const replaceable = {
    CREDENTIALS_KEY: unused && !installation.githubConfigured,
    ACCESS_KEY: unused,
  };
  const keys: Keys = {};
  for (const name of KEYS) {
    if (!saved.includes(name) || replaceable[name]) keys[name] = randomBytes(32).toString('base64');
  }
  const created = Object.entries(keys);
  if (created.length > 0) {
    await showOnce(
      [
        'Guarda estas claves en tu gestor de contraseñas. No se vuelven a mostrar.',
        ...(created.some(([name]) => saved.includes(name))
          ? ['Sustituyen a las que guardaste antes.']
          : []),
        '',
        ...created.map(([name, value]) => `${name}  ${value}`),
      ],
      '¿Las has guardado?',
    );
    for (const [name, value] of created) cloudflare.saveSecret(name, value);
  }
  if (!saved.includes('APP_ORIGIN')) cloudflare.saveSecret('APP_ORIGIN', address);
  done('Claves de Nexus');
  return keys;
}

async function allowDeployments(repository: github.Repository, accountId: string, address: string) {
  if (!repository.isEnvironmentLimited()) repository.limitEnvironment();
  const saved = repository.listSecrets();
  const replacesToken =
    saved.includes('CLOUDFLARE_API_TOKEN') &&
    repository.hasFailedDeployment() &&
    !(await responds(address)) &&
    (await confirm('El último despliegue falló. ¿Cambiar el token de Cloudflare?'));
  if (!saved.includes('CLOUDFLARE_API_TOKEN') || replacesToken) {
    say('\nCrea en Cloudflare el token con el que despliega GitHub. Los permisos ya van puestos.');
    openBrowser(cloudflare.TOKEN_URL);
    let token = '';
    while (!token) {
      const answer = await ask('Pega el token (no se verá)', { hidden: true });
      if (answer && (await cloudflare.acceptsToken(accountId, answer))) token = answer;
      else say('Ese token no llega a Workers y D1 de esta cuenta.');
    }
    repository.saveSecret('CLOUDFLARE_API_TOKEN', token);
  }
  if (!saved.includes('CLOUDFLARE_ACCOUNT_ID')) {
    repository.saveSecret('CLOUDFLARE_ACCOUNT_ID', accountId);
  }
  done('Permiso para desplegar desde GitHub');
}

async function deploy(repository: github.Repository, address: string) {
  if (!(await responds(address))) {
    if (!repository.hasPassedChecks()) {
      throw new SetupError(
        `La CI de master no está en verde. Míralo en https://github.com/${repository.name}/actions y repite.`,
      );
    }
    if (!(await confirm('¿Desplegar Nexus ahora?'))) {
      throw new SetupError('Sin desplegar. Repite el comando cuando quieras seguir.');
    }
    await repository.deploy();
  }
  done('Nexus desplegado');
}

async function addGitHubApp(address: string, credentialsKey: string | undefined) {
  if (!credentialsKey || !(await confirm('¿Crear ahora la GitHub App de Nexus?'))) {
    pending('GitHub App: se puede añadir en Nexus, en Integraciones');
    return;
  }
  say('En GitHub, elige un nombre y pulsa «Create GitHub App».');
  const app = await createGitHubApp(address, openBrowser);
  await storeGitHubApp(d1Executor(true), credentialsKey, app);
  done(`GitHub App: ${app.slug}`);
}

async function createAccounts(
  address: string,
  accessKey: string | undefined,
  { superadmin: invited, hasUser }: cloudflare.Installation,
) {
  if (!accessKey) throw new SetupError('No hay ACCESS_KEY. Repite el comando.');
  const superadmin = invited ?? (await askSuperadmin());
  const accounts = ['--superadmin', describeAccount(superadmin)];
  if (invited) accounts.push('--reset');
  if (!hasUser && (await confirm('¿Crear también tu usuario de diario?'))) {
    const user = await askUser(superadmin);
    accounts.push('--user', describeAccount(user));
  }
  const code = runCreateAccounts(accounts, accessKey);
  await showOnce(
    [
      `1. Abre ${address}/code?user=${superadmin.username}`,
      `2. Escribe el código ${code}. Vale 24 horas y un solo uso.`,
      '3. Define la contraseña y la app de autenticación.',
    ],
    '¿Has entrado?',
  );
  done('Superadmin');
}

type NewAccount = { username: string; email: string | null };

const describeAccount = ({ username, email }: NewAccount) =>
  email ? `${username}=${email}` : username;

async function askSuperadmin(): Promise<NewAccount> {
  return {
    username: await askName('Nombre del superadmin'),
    email: await askEmail('Correo del superadmin (opcional, Intro para dejarlo vacío)', {
      optional: true,
    }),
  };
}

async function askUser(superadmin: NewAccount): Promise<NewAccount> {
  for (;;) {
    const username = await askName('Nombre del usuario');
    const email = await askEmail('Correo del usuario');
    if (username !== superadmin.username && email !== superadmin.email) return { username, email };
    say('El nombre y el correo tienen que ser distintos de los del superadmin.');
  }
}

async function askName(question: string) {
  for (;;) {
    const name = accountName.safeParse(await ask(question));
    if (name.success) return name.data;
    say('El nombre lleva de 2 a 39 letras sin tilde, números, puntos o guiones.');
  }
}

async function askEmail(question: string, { optional = false } = {}) {
  for (;;) {
    const answer = await ask(question);
    if (optional && !answer) return null;
    const email = accountEmail.safeParse(answer);
    if (email.success) return email.data;
    say('El correo no es válido.');
  }
}

function runCreateAccounts(accounts: string[], accessKey: string) {
  const script = join(import.meta.dirname, '../create-accounts.ts');
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--import', 'tsx', script, ...accounts, '--remote'],
    {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      env: { ...process.env, ACCESS_KEY: accessKey },
    },
  );
  const code = stdout.match(/Code: (\d+)/)?.[1];
  if (status !== 0 || !code) throw new Error(`No se han podido crear las cuentas\n${stderr}`);
  return code;
}

async function responds(address: string) {
  try {
    const response = await fetch(`${address}/health`, { signal: AbortSignal.timeout(10_000) });
    const health = (await response.json()) as { status?: string };
    return response.ok && health.status === 'ok';
  } catch {
    return false;
  }
}

/** Only says what is ready: neither keys, nor emails, nor names. */
async function check() {
  const steps: [string, boolean][] = [];
  const report = () => {
    for (const [name, ready] of steps) (ready ? done : pending)(name);
    const next = steps.find(([, ready]) => !ready);
    say(
      next
        ? `\nSiguiente paso: ${next[0]}. Ejecuta npm run setup en tu terminal.`
        : '\nTodo listo.',
    );
  };

  const installed = github.isInstalled();
  steps.push(['GitHub CLI', installed]);
  const loggedIn = installed && github.isLoggedIn();
  steps.push(['Sesión de GitHub', loggedIn]);
  const accounts = cloudflare.listAccounts();
  steps.push(['Sesión de Cloudflare', accounts !== undefined]);
  if (!loggedIn || !accounts) return report();

  const repository = new github.Repository(github.readRepository());
  const deploymentSecrets = repository.listSecrets();
  steps.push([
    'Permiso para desplegar desde GitHub',
    repository.isEnvironmentLimited() &&
      github.DEPLOYMENT_SECRETS.every((name) => deploymentSecrets.includes(name)),
  ]);

  const accountId =
    process.env['CLOUDFLARE_ACCOUNT_ID'] ?? (accounts.length === 1 ? accounts[0]?.id : undefined);
  if (!accountId) {
    throw new SetupError(
      'Hay varias cuentas de Cloudflare: indica cuál con CLOUDFLARE_ACCOUNT_ID.',
    );
  }
  process.env['CLOUDFLARE_ACCOUNT_ID'] = accountId;
  const subdomain = await cloudflare.readSubdomain(accountId);
  const address = repository.readAddress();
  const database = cloudflare.hasDatabase();
  const secrets = cloudflare.listSecrets();
  const installation = database ? cloudflare.readInstallation() : undefined;
  const deployed = address ?? (subdomain && `https://nexus.${subdomain}.workers.dev`);
  steps.push(
    ['Subdominio de Cloudflare', subdomain !== undefined],
    ['Base de datos', database],
    ['Claves de Nexus', [...KEYS, 'APP_ORIGIN'].every((name) => secrets.includes(name))],
    ['Nexus desplegado', deployed ? await responds(deployed) : false],
    ['GitHub App', installation?.githubConfigured ?? false],
    ['Superadmin', installation?.superadmin?.active ?? false],
    ['Aviso de caída', address !== undefined],
  );
  report();
}

try {
  if (process.argv.includes('--check')) await check();
  else await setUp();
} catch (error) {
  console.error(`\n✗ ${error instanceof Error ? error.message : error}`);
  if (!(error instanceof SetupError)) {
    console.error('\nPuedes repetir el comando: sigue por donde se quedó.');
  }
  process.exitCode = 1;
}
