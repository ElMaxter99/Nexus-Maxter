import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { accountEmail, accountName } from '../../src/admin/routes';
import { d1Executor } from '../wrangler';
import * as cloudflare from './cloudflare';
import * as github from './github';
import { createGitHubApp, storeGitHubApp } from './github-app';
import { SetupNotes } from './notes';
import { nexusAddress, parseSubdomain } from './subdomain';
import {
  ask,
  bold,
  confirm,
  dim,
  done,
  fail,
  link,
  note,
  numberSteps,
  openBrowser,
  pending,
  progress,
  SetupError,
  say,
  showOnce,
  step,
  warn,
} from './terminal';

const KEYS = ['CREDENTIALS_KEY', 'ACCESS_KEY'] as const;
const LINK_AFTER_SECONDS = 15;
type Keys = Partial<Record<(typeof KEYS)[number], string>>;

function requireTerminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new SetupError(
      'Este comando muestra claves: ejecútalo tú en una terminal, no a través de un agente. Para ver qué falta: npm run setup:check',
    );
  }
}

async function setUp() {
  requireTerminal();
  numberSteps(10);
  say(`\n${bold('Nexus')} · Primera puesta en marcha`);
  say(dim('Puedes parar con Ctrl+C y repetir el comando: sigue por donde se quedó.\n'));

  progress('Comprobando GitHub…');
  const repository = await enterGitHub();
  progress('Comprobando Cloudflare…');
  const account = await enterCloudflare();
  progress('Comprobando la dirección…');
  const address = await chooseAddress(account.id, repository);
  const notes = new SetupNotes(address);

  progress('Preparando la base de datos…');
  if (!cloudflare.hasDatabase()) cloudflare.createDatabase();
  const before = cloudflare.readInstallation();
  done('Base de datos');

  progress('Comprobando las claves…');
  const keys = await saveKeys(before, address, (created) =>
    keepCopy(notes, 'de las claves', {
      Dirección: address,
      Repositorio: repository.name,
      'Cuenta de Cloudflare': account.name,
      ...created,
    }),
  );
  progress('Comprobando el permiso para desplegar…');
  await allowDeployments(repository, account.id, address, notes);
  progress('Comprobando si Nexus responde…');
  await deploy(repository, address);
  if (!repository.readAddress()) repository.saveAddress(address);
  done('Aviso de caída');

  progress('Comprobando la instalación…');
  const installation = cloudflare.readInstallation();
  const { superadmin, githubConfigured } = installation;
  if (!githubConfigured) await addGitHubApp(address, keys.CREDENTIALS_KEY, notes);
  else done('GitHub App');
  if (superadmin?.active) done('Superadmin');
  else await createAccounts(address, keys.ACCESS_KEY, installation, notes);

  say(`\n${bold('Nexus está listo')}  ${link(address)}\n`);
  say('Falta configurar el correo, dentro de Nexus. La guía sigue en');
  say(link(`https://github.com/${repository.name}/blob/master/docs/setup.md#después-del-comando`));
  if (notes.exist) {
    say();
    warn(`Tus claves siguen sin cifrar en ${bold(notes.shownPath)}`);
    say('  Pásalas a tu gestor de contraseñas y borra esa carpeta.');
  }
  say();
}

function keepCopy(notes: SetupNotes, what: string, entries: Record<string, string>) {
  const saved = notes.save(entries);
  if (saved) note(`Se ha guardado una copia ${what} en`);
  else warn(`No se ha podido guardar una copia ${what} en`);
  say(`  ${link(notes.shownPath)}\n`);
  return saved;
}

async function enterGitHub() {
  if (!github.isInstalled()) {
    throw new SetupError('Falta GitHub CLI. Instálalo desde https://cli.github.com y repite.');
  }
  if (!github.isLoggedIn()) {
    step(
      1,
      'Entra en GitHub',
      'GitHub te da un código de 8 caracteres. Cópialo, pulsa Intro y pégalo en la',
      'página que se abre. Si antes te pregunta por las credenciales de Git, di que sí.',
    );
    github.logIn();
  }
  const repository = new github.Repository(github.readRepository());
  if (!repository.isAdministrator()) {
    throw new SetupError(`Tu cuenta de GitHub no administra ${repository.name}.`);
  }
  done('GitHub', repository.name);
  return repository;
}

async function enterCloudflare() {
  if (!cloudflare.listAccounts()) {
    step(
      2,
      'Entra en Cloudflare',
      'Cloudflare es donde se aloja Nexus, gratis. Se abre el navegador: entra o crea',
      `tu cuenta y pulsa ${bold('Authorize')}. Cuando diga que está autorizado, vuelve aquí.`,
    );
    let showedLink = false;
    await cloudflare.logIn((seconds, url) => {
      if (url && !showedLink && seconds >= LINK_AFTER_SECONDS) {
        say(dim('¿No se ha abierto el navegador? Entra aquí:'));
        say(`${link(url)}\n`);
        showedLink = true;
      }
      progress(`Esperando a que autorices en el navegador… ${formatTime(seconds)}`);
    });
    progress('Comprobando la cuenta…');
  }
  const account = await chooseAccount(cloudflare.listAccounts() ?? []);
  process.env['CLOUDFLARE_ACCOUNT_ID'] = account.id;
  done('Cloudflare', account.name);
  return account;
}

async function chooseAccount(accounts: cloudflare.CloudflareAccount[]) {
  const chosen = accounts.find(({ id }) => id === process.env['CLOUDFLARE_ACCOUNT_ID']);
  if (chosen) return chosen;
  if (accounts.length === 0) throw new SetupError('Cloudflare no muestra ninguna cuenta.');
  if (accounts.length > 1) {
    step(2, 'Elige la cuenta de Cloudflare');
    accounts.forEach(({ name }, index) => {
      say(`${dim(`${index + 1}.`)} ${name}`);
    });
  }
  let account = accounts.length === 1 ? accounts[0] : undefined;
  while (!account) {
    account = accounts[Number(await ask('Número de la cuenta')) - 1];
    if (!account) warn(`Escribe un número del 1 al ${accounts.length}.`);
  }
  return account;
}

async function chooseAddress(accountId: string, repository: github.Repository) {
  const current = await cloudflare.readSubdomain(accountId);
  const subdomain = current ?? (await reserveSubdomain(accountId, repository));
  const address = nexusAddress(subdomain);
  done('Dirección', address);
  return address;
}

async function reserveSubdomain(accountId: string, repository: github.Repository) {
  const example = `https://nexus.${bold('tu-nombre')}.workers.dev`;
  step(
    3,
    'Elige la dirección de Nexus',
    'Es la página que abrirás para usar Nexus. Cloudflare te da una gratis, así:',
    '',
    `    ${example}`,
    '',
    `Tú eliges la parte ${bold('tu-nombre')}. Lo normal es tu nombre, tu usuario o tu marca.`,
    '',
    `${dim('•')} Solo letras sin tilde, números y guiones, sin espacios.`,
    `${dim('•')} Nadie más puede tenerla en Cloudflare: si está cogida, pruebas otra.`,
    `${dim('•')} Vale para toda tu cuenta: otras apps que publiques ahí también la llevarán.`,
    `${dim('•')} Piénsala bien: cambiarla después obliga a rehacer la GitHub App y las passkeys.`,
  );
  const suggestion = parseSubdomain(repository.name.split('/')[0] ?? '') ?? '';
  for (;;) {
    const name = parseSubdomain(await ask('Tu parte de la dirección', { suggestion }));
    if (!name) {
      warn('No vale. Usa letras sin tilde, números y guiones, sin guion al principio ni al final.');
      continue;
    }
    say(`Nexus quedará en ${link(nexusAddress(name))}`);
    if (!(await confirm('¿La reservamos?'))) continue;
    progress('Reservando la dirección…');
    const problem = await cloudflare.createSubdomain(accountId, name);
    if (!problem) return name;
    warn(`Cloudflare no acepta «${name}»; puede que ya sea de otra persona. Prueba otra.`);
    say(dim(`  Respuesta de Cloudflare: ${problem}`));
  }
}

/** Until the superadmin gets in, nothing depends on the keys and they can be replaced. */
async function saveKeys(
  installation: cloudflare.Installation,
  address: string,
  keepCopyOf: (keys: Record<string, string>) => boolean,
): Promise<Keys> {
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
    step(
      5,
      'Guarda las claves de Nexus',
      'Con ellas Nexus cifra tus datos y protege las cuentas. Si se pierden, no hay',
      'forma de recuperarlas.',
    );
    const copied = keepCopyOf(Object.fromEntries(created));
    await ask('Pulsa Intro para verlas');
    await showOnce(
      'Guarda estas claves en tu gestor de contraseñas',
      [
        copied
          ? 'Aquí solo se muestran una vez. También están, sin cifrar, en la copia guardada.'
          : 'No se vuelven a mostrar y no hay copia: guárdalas antes de seguir.',
        ...(created.some(([name]) => saved.includes(name))
          ? ['Sustituyen a las que guardaste antes.']
          : []),
        '',
        ...created.map(([name, value]) => `${dim(name.padEnd(16))} ${bold(value ?? '')}`),
      ],
      '¿Las has guardado?',
    );
    progress('Guardando las claves en Cloudflare…');
    for (const [name, value] of created) cloudflare.saveSecret(name, value);
  }
  if (!saved.includes('APP_ORIGIN')) cloudflare.saveSecret('APP_ORIGIN', address);
  done('Claves de Nexus');
  return keys;
}

async function allowDeployments(
  repository: github.Repository,
  accountId: string,
  address: string,
  notes: SetupNotes,
) {
  if (!repository.isEnvironmentLimited()) repository.limitEnvironment();
  const saved = repository.listSecrets();
  const replacesToken =
    saved.includes('CLOUDFLARE_API_TOKEN') &&
    repository.hasFailedDeployment() &&
    !(await responds(address)) &&
    (await confirm('El último despliegue falló. ¿Cambiar el token de Cloudflare?'));
  if (!saved.includes('CLOUDFLARE_API_TOKEN') || replacesToken) {
    await replaceToken(repository, accountId, notes);
  }
  if (!saved.includes('CLOUDFLARE_ACCOUNT_ID')) {
    repository.saveSecret('CLOUDFLARE_ACCOUNT_ID', accountId);
  }
  done('Permiso para desplegar');
}

async function replaceToken(
  repository: github.Repository,
  accountId: string,
  notes: SetupNotes | undefined,
) {
  step(
    6,
    'Da permiso a GitHub para desplegar',
    'Se abre Cloudflare con un token casi listo: solo puede tocar Workers y D1.',
    '',
    `${dim('1.')} En ${bold('Token expiration')} elige ${bold('1 year')}. Así, si se filtra, no vale para siempre.`,
    `${dim('2.')} Sigue hasta el final, pulsa ${bold('Create token')} y copia el token.`,
    `${dim('3.')} Pégalo aquí. No hace falta que lo guardes: si caduca, se crea otro.`,
  );
  openBrowser(cloudflare.TOKEN_URL);
  const { token, expiry } = await askToken(accountId);
  progress('Guardando el token en GitHub…');
  repository.saveSecret('CLOUDFLARE_API_TOKEN', token);
  const validity = expiry ? `caduca el ${formatDate(expiry)}` : 'sin fecha de caducidad conocida';
  note(`Token guardado en GitHub: ${validity}`);
  if (notes) {
    keepCopy(notes, 'de la caducidad del token', {
      'Token de despliegue': `${validity}. Para renovarlo: npm run setup:token`,
    });
  }
}

async function askToken(accountId: string) {
  for (;;) {
    const token = await ask('Pega el token (no se verá)', { hidden: true });
    progress('Comprobando el token…');
    if (!token || !(await cloudflare.acceptsToken(accountId, token))) {
      warn('Ese token no sirve para Workers y D1 de esta cuenta. Cópialo entero o crea otro.');
      continue;
    }
    const expiry = await cloudflare.readTokenExpiry(accountId, token);
    if (expiry !== null) return { token, expiry };
    warn('Este token no caduca nunca. Es más seguro crear otro con 1 año.');
    if (await confirm('¿Usarlo de todas formas?')) return { token, expiry };
  }
}

/** The token only serves to deploy: Nexus keeps working while it is renewed. */
async function renewToken() {
  requireTerminal();
  say(`\n${bold('Nexus')} · Renovar el token de despliegue`);
  say(dim('Nexus sigue funcionando mientras tanto.\n'));

  progress('Comprobando GitHub…');
  const repository = await enterGitHub();
  progress('Comprobando Cloudflare…');
  const account = await enterCloudflare();
  if (!repository.isEnvironmentLimited()) {
    throw new SetupError('GitHub no está preparado para desplegar. Ejecuta antes npm run setup.');
  }
  const address = repository.readAddress();
  const notes = address ? new SetupNotes(address) : undefined;
  await replaceToken(repository, account.id, notes?.exist ? notes : undefined);
  repository.saveSecret('CLOUDFLARE_ACCOUNT_ID', account.id);

  say(`\n${bold('Listo.')} El próximo despliegue usará el token nuevo.`);
  say('Borra el anterior en Cloudflare:');
  say(`${link(cloudflare.TOKENS_PAGE)}\n`);
}

async function deploy(repository: github.Repository, address: string) {
  if (!(await responds(address))) {
    if (!repository.hasPassedChecks()) {
      throw new SetupError(
        `La CI de master no está en verde. Míralo en https://github.com/${repository.name}/actions y repite.`,
      );
    }
    step(
      7,
      'Despliega Nexus',
      'GitHub publica Nexus en tu cuenta de Cloudflare. Tarda unos minutos.',
    );
    if (!(await confirm('¿Desplegar Nexus ahora?'))) {
      throw new SetupError('Sin desplegar. Repite el comando cuando quieras seguir.');
    }
    progress('Iniciando el despliegue…');
    const started = Date.now();
    let showedLink = false;
    await repository.deploy(({ url, completed, total }) => {
      if (!showedLink) say(`\n${dim('Detalle:')} ${link(url)}`);
      showedLink = true;
      const count = total > 0 ? `paso ${completed} de ${total}` : 'en cola';
      const time = formatTime(Math.floor((Date.now() - started) / 1000));
      progress(`Desplegando… ${count} · ${time}`);
    });
  }
  done('Nexus desplegado');
}

async function addGitHubApp(
  address: string,
  credentialsKey: string | undefined,
  notes: SetupNotes,
) {
  if (credentialsKey) {
    step(
      9,
      'Crea la GitHub App',
      'Con ella Nexus ve tus repositorios y lanza sus despliegues. En la página que se',
      `abre, ponle un nombre que no use nadie y pulsa ${bold('Create GitHub App')}.`,
    );
  }
  if (!credentialsKey || !(await confirm('¿Crear ahora la GitHub App de Nexus?'))) {
    pending('GitHub App', 'se puede añadir en Nexus, en Integraciones');
    return;
  }
  const app = await createGitHubApp(address, (url) => {
    openBrowser(url);
    progress('Esperando a que la crees en el navegador…');
  });
  progress('Guardando la GitHub App en Nexus…');
  await storeGitHubApp(d1Executor(true), credentialsKey, app);
  keepCopy(notes, 'del nombre de la GitHub App', { Dirección: address, 'GitHub App': app.slug });
  done('GitHub App', app.slug);
}

async function createAccounts(
  address: string,
  accessKey: string | undefined,
  { superadmin: invited, hasUser }: cloudflare.Installation,
  notes: SetupNotes,
) {
  if (!accessKey) throw new SetupError('No hay ACCESS_KEY. Repite el comando.');
  step(
    10,
    'Crea tus cuentas',
    `${bold('Superadmin')}: configura Nexus y gestiona las cuentas. Solo para eso.`,
    `${bold('Usuario de diario')}: con el que ves y despliegas tus proyectos.`,
  );
  const superadmin = invited ?? (await askSuperadmin());
  const accounts = ['--superadmin', describeAccount(superadmin)];
  if (invited) accounts.push('--reset');
  let user: NewAccount | undefined;
  if (!hasUser && (await confirm('¿Crear también tu usuario de diario?'))) {
    user = await askUser(superadmin);
    accounts.push('--user', describeAccount(user));
  }
  progress('Creando las cuentas…');
  const code = runCreateAccounts(accounts, accessKey);
  keepCopy(notes, 'de los nombres de las cuentas', {
    Dirección: address,
    Superadmin: describeForNotes(superadmin),
    ...(user ? { 'Usuario de diario': describeForNotes(user) } : {}),
  });
  await ask('Pulsa Intro para ver el código de entrada');
  await showOnce(
    'Entra como superadmin',
    [
      `1. Abre ${link(`${address}/code?user=${superadmin.username}`)}`,
      `2. Escribe el código ${bold(code)}. Vale 24 horas y un solo uso.`,
      '3. Define la contraseña y la app de autenticación.',
    ],
    '¿Has entrado?',
  );
  done('Superadmin');
}

type NewAccount = { username: string; email: string | null };

const describeAccount = ({ username, email }: NewAccount) =>
  email ? `${username}=${email}` : username;
const describeForNotes = ({ username, email }: NewAccount) =>
  email ? `${username} (${email})` : username;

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
    warn('El nombre y el correo tienen que ser distintos de los del superadmin.');
  }
}

async function askName(question: string) {
  for (;;) {
    const name = accountName.safeParse(await ask(question));
    if (name.success) return name.data;
    warn('El nombre lleva de 2 a 39 letras sin tilde, números, puntos o guiones.');
  }
}

async function askEmail(question: string, { optional = false } = {}) {
  for (;;) {
    const answer = await ask(question);
    if (optional && !answer) return null;
    const email = accountEmail.safeParse(answer);
    if (email.success) return email.data;
    warn('El correo no es válido.');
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

const formatDate = (date: Date) => date.toLocaleDateString('es-ES', { dateStyle: 'long' });
const formatTime = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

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
  const deployed = address ?? (subdomain && nexusAddress(subdomain));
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
  else if (process.argv.includes('--token')) await renewToken();
  else await setUp();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
  if (!(error instanceof SetupError)) {
    say('\nPuedes repetir el comando: sigue por donde se quedó.');
  }
  process.exitCode = 1;
}
