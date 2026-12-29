import { createHash } from 'node:crypto';
import nacl from 'tweetnacl';

type Commit = { sha: string; message: string; at: number };
type Repository = {
  name: string;
  private: boolean;
  commits: Commit[];
  tags: Map<string, string>;
  files: Record<string, string>;
  branches: Map<string, string>;
};
type Job = { name: string; steps: string[] };
type Run = {
  id: number;
  repository: string;
  workflow: string;
  event: string;
  title: string;
  sha: string;
  startedAt: number;
  attempt: number;
  fails: boolean;
  cancelled: boolean;
};
type Deploy = {
  id: string;
  sha: string;
  target: 'production' | null;
  branch: string;
  createdAt: number;
  fails: boolean;
  cancelled: boolean;
};
export type SimulatorSettings = { failNext?: boolean; seconds?: number; siteDown?: boolean };

type Call = { method: string; url: URL; path: string; body: Record<string, unknown> };
type Answer = unknown;

const HOUR = 3_600_000;
const secretsKey = Buffer.from(nacl.box.keyPair().publicKey).toString('base64');
const jobs: Job[] = [
  { name: 'Pruebas', steps: ['Descargar código', 'Ejecutar pruebas'] },
  { name: 'Imagen', steps: ['Compilar imagen', 'Subir imagen'] },
  { name: 'Servidor', steps: ['Actualizar servicio', 'Comprobar web'] },
];

const shaOf = (text: string) => createHash('sha1').update(text).digest('hex');
const failure = (status: number, body: object = {}) => Response.json(body, { status });
const iso = (time: number) => new Date(time).toISOString();

const workflow = (name: string, input: string) => `name: ${name}
on:
  workflow_dispatch:
    inputs:
      ${input}:
        type: string
        required: true
jobs: {}
`;

/** A made-up shop whose repositories, runs and deploys remember what Nexus asks of them. */
class Shop {
  readonly repositories = new Map<string, Repository>();
  readonly runs: Run[] = [];
  readonly vercel: Deploy[] = [];
  readonly render: Deploy[] = [];
  readonly settings: Required<SimulatorSettings> = { failNext: false, seconds: 3, siteDown: false };
  production = '';
  autoAssignCustomDomains = true;
  autoDeployTrigger = 'commit';
  live = '';
  private nextRun = 1;

  constructor(
    readonly owner: string,
    readonly installation: number,
  ) {
    const deploying = {
      'package.json': '{"scripts":{"build":"x","test":"x"}}',
      'package-lock.json': '{}',
      Dockerfile: 'FROM scratch',
    };
    this.add('api', ['Turnos de reparto', 'Pedidos por correo', 'Corregir total del carrito'], {
      ...deploying,
      '.github/workflows/deploy-pre.yml': workflow('Desplegar en PRE', 'ref'),
      '.github/workflows/deploy-prod.yml': workflow('Desplegar en PRO', 'tag'),
    });
    this.add('panel', ['Inicio del panel', 'Filtro por tienda'], deploying);
    this.add('app', ['Primera versión', 'Aviso de reparto'], deploying);
    this.add('web', ['Portada de otoño', 'Pago con Bizum', 'Carrito más rápido', 'Menú nuevo'], {
      'package.json': `{"dependencies":{"@${owner}/botones":"^1.0.0"}}`,
    });
    this.add('pagos', ['Cobros', 'Devoluciones', 'Recibos por correo'], {});
    this.add('librerias', ['Botones', 'Iconos'], { 'package.json': '{"version":"1.1.0"}' });
    this.repository('api').tags.set('v1.0.0', this.repository('api').commits[0]?.sha ?? '');
    this.repository('api').tags.set('v1.1.0', this.repository('api').commits[1]?.sha ?? '');
    this.repository('api').tags.set('v1.2.0', this.repository('api').commits[2]?.sha ?? '');

    const past = { fails: false, cancelled: false, branch: 'main' };
    const deploysOf = (name: string, prefix: string, until: number) =>
      this.repository(name)
        .commits.slice(0, until)
        .map(({ sha, at }, index) => ({
          ...past,
          id: `${prefix}${index + 1}${owner.replace(/\W/g, '')}`,
          sha,
          target: 'production' as const,
          createdAt: at + 60_000,
        }));
    this.vercel.push(...deploysOf('web', 'dpl_', 3));
    this.render.push(...deploysOf('pagos', 'dep-', 2));
    this.production = this.vercel.at(-1)?.id ?? '';
    this.live = this.render.at(-1)?.id ?? '';
  }

  repository(name: string) {
    const found = this.repositories.get(name);
    if (!found) throw new Error(`No repository ${name}`);
    return found;
  }

  private add(name: string, titles: string[], files: Record<string, string>) {
    const commits = titles.map((message, index) => ({
      sha: shaOf(`${this.owner}/${name}/${index}`),
      message,
      at: Date.now() - (titles.length - index) * 30 * HOUR,
    }));
    const head = commits.at(-1)?.sha ?? '';
    this.repositories.set(name, {
      name: `${this.owner}/${name}`,
      private: true,
      commits,
      tags: new Map(),
      files,
      branches: new Map([
        ['develop', head],
        ['main', head],
      ]),
    });
  }

  /** What Vercel does by itself when somebody pushes to a branch other than production. */
  pushPreview() {
    const { sha } = this.repository('web').commits.at(-1) ?? { sha: '' };
    this.vercel.push({
      id: `dpl_${this.vercel.length + 1}${this.owner.replace(/\W/g, '')}`,
      sha,
      target: null,
      branch: 'develop',
      createdAt: Date.now() - HOUR,
      fails: false,
      cancelled: false,
    });
  }

  takeFailure() {
    const { failNext } = this.settings;
    this.settings.failNext = false;
    return failNext;
  }

  startRun(repository: string, workflowFile: string, ref: string) {
    const { commits, tags, branches } = this.repository(repository);
    const sha = tags.get(ref) ?? branches.get(ref) ?? commits.find((one) => one.sha === ref)?.sha;
    if (!sha) return undefined;
    const run: Run = {
      id: this.installation * 1_000 + this.nextRun++,
      repository,
      workflow: workflowFile,
      event: 'workflow_dispatch',
      title: `Desplegar ${ref}`,
      sha,
      startedAt: Date.now(),
      attempt: 1,
      fails: this.takeFailure(),
      cancelled: false,
    };
    this.runs.push(run);
    return run;
  }

  /** From 0 to 1, how much of its work a deploy has done. */
  progress(startedAt: number) {
    return Math.min(1, (Date.now() - startedAt) / (this.settings.seconds * 1_000));
  }
}

export class Simulator {
  private readonly shops = new Map<string, Shop>();
  private readonly mails = new Map<string, { subject: string; text: string }[]>();

  shop(owner: string) {
    const known = this.shops.get(owner);
    if (known) return known;
    const shop = new Shop(owner, this.shops.size + 1);
    this.shops.set(owner, shop);
    return shop;
  }

  mailsTo(address: string) {
    return this.mails.get(address) ?? [];
  }

  answer = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const token = (new Headers(init.headers).get('authorization') ?? '').replace('Bearer ', '');
    const call = {
      method: init.method ?? 'GET',
      url,
      path: decodeURIComponent(url.pathname),
      body: bodyOf(init.body),
    };
    const reply = this.route(call, token);
    if (reply === undefined) throw new Error(`Unexpected ${call.method} ${url.href}`);
    return reply instanceof Response ? reply : Response.json(reply);
  };

  private route(call: Call, token: string): Answer {
    const { host } = call.url;
    if (host === 'api.resend.com') return this.mail(call, token);
    if (host === 'github.com') return authorize(call);
    if (host === 'api.github.com') return this.github(call, token);
    if (host === 'api.vercel.com') return this.vercel(call, token);
    if (host === 'api.render.com') return this.render(call, token);
    if (host === 'registry.npmjs.org') return this.npm(call);
    if (host === 'logs.example.com') return new Response(logOf(call.path.includes('fails')));
    const owner = /([\w-]+)\.example\.com$/.exec(host)?.[1] ?? '';
    return new Response('', { status: this.shop(owner).settings.siteDown ? 503 : 200 });
  }

  private mail({ body }: Call, token: string): Answer {
    if (token === 're_mala') return failure(401, { name: 'validation_error' });
    const { to, subject, text } = body as { to: string[]; subject: string; text: string };
    const address = to[0] ?? '';
    this.mails.set(address, [...this.mailsTo(address), { subject, text }]);
    return { id: 'demo' };
  }

  private github({ method, url, path, body }: Call, token: string): Answer {
    if (path === '/app') return { slug: 'nexus-demo', client_id: 'Iv1.demo' };
    if (method === 'DELETE') return new Response(null, { status: 204 });
    const issued = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path);
    if (issued) {
      const shop = [...this.shops.values()].find((one) => one.installation === Number(issued[1]));
      return shop ? { token: `ghs_${shop.owner}` } : failure(404);
    }
    const shop = this.shop(token.slice(4));
    const { owner } = shop;
    if (path === '/user') return { id: 7, login: `ana-${owner}` };
    if (path === '/user/installations') {
      const account = { id: 8, login: owner, type: 'Organization' };
      return { installations: [{ id: shop.installation, account }] };
    }
    if (path.startsWith('/user/memberships')) return { role: 'admin', state: 'active' };
    if (path === '/installation/repositories') {
      const repositories = [...shop.repositories.values()].map(describeRepository);
      return { total_count: repositories.length, repositories };
    }
    if (path === '/graphql') {
      return body['variables'] ? snapshot(shop, body) : packageFiles(shop, String(body['query']));
    }
    const [, name = '', rest = ''] = /^\/repos\/[^/]+\/([^/]+)(.*)$/.exec(path) ?? [];
    if (!shop.repositories.has(name)) return failure(404);
    if (rest.startsWith('/actions')) return this.actions(shop, name, { method, url, rest, body });
    return repositoryAnswer(shop.repository(name), { method, url, rest, body });
  }

  private actions(
    shop: Shop,
    name: string,
    { method, rest, body }: { method: string; url: URL; rest: string; body: Call['body'] },
  ): Answer {
    if (rest === '/actions/workflows') {
      const paths = Object.keys(shop.repository(name).files).filter((path) => /\.yml$/.test(path));
      return { workflows: paths.map((path) => ({ name: path, path, state: 'active' })) };
    }
    if (rest === '/actions/secrets') return { secrets: [] };
    if (rest === '/actions/secrets/public-key') return { key_id: '1', key: secretsKey };
    if (rest.startsWith('/actions/secrets/')) return new Response(null, { status: 201 });
    if (rest === '/actions/runners') return { runners: [{ status: 'online' }] };
    if (rest === '/actions/runs') {
      const path = '.github/workflows/ci.yml';
      return { workflow_runs: [{ path, status: 'completed', conclusion: 'success' }] };
    }
    const dispatched = /^\/actions\/workflows\/([^/]+)\/dispatches$/.exec(rest);
    if (dispatched) {
      const [ref = ''] = Object.values((body['inputs'] ?? {}) as Record<string, string>);
      const run = shop.startRun(name, dispatched[1] ?? '', ref);
      return run
        ? { workflow_run_id: run.id, html_url: `https://github.com/${shop.owner}/${name}/actions` }
        : failure(422);
    }
    const history = /^\/actions\/workflows\/([^/]+)\/runs$/.exec(rest);
    if (history) {
      const own = shop.runs.filter((run) => run.repository === name && run.workflow === history[1]);
      return { workflow_runs: own.toReversed().map((run) => describeRun(shop, run)) };
    }
    const log = /^\/actions\/jobs\/(\d+)(\d)\/logs$/.exec(rest);
    if (log) {
      const run = shop.runs.find(({ id }) => id === Number(log[1]));
      const file = run?.fails && log[2] === '1' ? 'fails' : 'works';
      return new Response(null, {
        status: 302,
        headers: { location: `https://logs.example.com/${file}` },
      });
    }
    const [, id, action = ''] = /^\/actions\/runs\/(\d+)(.*)$/.exec(rest) ?? [];
    const run = shop.runs.find((one) => one.id === Number(id));
    if (!run) return method === 'GET' ? failure(404) : failure(404);
    if (action === '') return describeRun(shop, run);
    if (action === '/jobs') return { jobs: describeJobs(shop, run) };
    if (action === '/cancel') {
      if (shop.progress(run.startedAt) === 1) return failure(409);
      run.cancelled = true;
      return {};
    }
    if (action === '/rerun-failed-jobs') {
      Object.assign(run, { attempt: run.attempt + 1, startedAt: Date.now(), fails: false });
      return {};
    }
    return undefined;
  }

  private vercel({ method, url, path, body }: Call, token: string): Answer {
    if (path === '/v2/oauth/access_token') {
      const code = String(body['code'] ?? '');
      const installation = String(body['installation_id'] ?? '');
      if (installation === 'icfg_nexuscheck') return failure(400, { error: 'invalid_grant' });
      if (installation) return { access_token: installation.replace('icfg', 'vca') };
      if (!code.startsWith('valido-')) return failure(400, { error: 'invalid_grant' });
      const id = `icfg_${code.replace('valido-', '')}`;
      return { access_token: 'x', installation_id: id, team_id: null };
    }
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (token === 'vca_malo') return failure(401);
    const shop = this.shop(token.slice(4));
    const { owner } = shop;
    const web = shop.repository('web');
    const project = {
      id: `prj_${owner.replace(/\W/g, '')}`,
      name: 'web',
      link: { type: 'github', org: owner, repo: 'web', productionBranch: 'main' },
      autoAssignCustomDomains: shop.autoAssignCustomDomains,
      targets: { production: { id: shop.production, alias: [`web.${owner}.example.com`] } },
      lastAliasRequest: null,
    };
    if (path === '/v2/user') return { user: { username: `ana-${owner}` } };
    if (path === '/v2/teams') return { teams: [] };
    if (path === '/v10/projects') return { projects: [project], pagination: { next: null } };
    if (path === '/v7/deployments') {
      return {
        deployments: shop.vercel.toReversed().map((deploy) => ({
          uid: deploy.id,
          url: `${deploy.id}.${owner}.example.com`,
          created: deploy.createdAt,
          state: vercelState(shop, deploy),
          target: deploy.target,
          meta: {
            githubCommitSha: deploy.sha,
            githubCommitRef: deploy.branch,
            githubCommitMessage: web.commits.find(({ sha }) => sha === deploy.sha)?.message,
          },
        })),
      };
    }
    if (path === '/v13/deployments') {
      const source = body['gitSource'] as { sha: string; ref: string } | undefined;
      const previous = shop.vercel.find(({ id }) => id === body['deploymentId']);
      const deploy: Deploy = {
        id: `dpl_${shop.vercel.length + 1}${owner.replace(/\W/g, '')}`,
        sha: source?.sha ?? previous?.sha ?? '',
        branch: source?.ref ?? previous?.branch ?? 'main',
        target: body['target'] === 'production' ? 'production' : null,
        createdAt: Date.now(),
        fails: shop.takeFailure(),
        cancelled: false,
      };
      shop.vercel.push(deploy);
      return { id: deploy.id, readyState: 'QUEUED' };
    }
    const [, action, id] = /\/(rollback|promote)\/(\w+)$/.exec(path) ?? [];
    if (action) {
      shop.production = id ?? '';
      if (action === 'rollback') shop.autoAssignCustomDomains = false;
      return {};
    }
    if (path.startsWith('/v9/projects/')) {
      if (method === 'PATCH')
        shop.autoAssignCustomDomains = Boolean(body['autoAssignCustomDomains']);
      return project;
    }
    const deploy = shop.vercel.find((one) => path.includes(one.id));
    if (!deploy) return failure(404);
    if (path.endsWith('/events')) {
      return logOf(deploy.fails)
        .split('\n')
        .reverse()
        .map((text) => ({ text }));
    }
    if (path.endsWith('/cancel')) {
      deploy.cancelled = true;
      return {};
    }
    const readyState = vercelState(shop, deploy);
    if (readyState === 'READY' && deploy.target && shop.autoAssignCustomDomains) {
      const newest = shop.vercel.findLast(
        (one) => one.target && vercelState(shop, one) === 'READY',
      );
      shop.production = newest?.id ?? shop.production;
    }
    return {
      id: deploy.id,
      readyState,
      errorMessage: deploy.fails ? 'build' : null,
      url: url.host,
    };
  }

  private render({ method, path, body }: Call, token: string): Answer {
    if (token === 'rnd_mala') return failure(401);
    const shop = this.shop(token.slice(4));
    const { owner } = shop;
    const id = `srv-${owner}`;
    const service = {
      id,
      ownerId: 'tea-1',
      name: 'pagos',
      type: 'web_service',
      repo: `https://github.com/${owner}/pagos`,
      branch: 'main',
      dashboardUrl: `https://dashboard.render.com/web/${id}`,
      autoDeployTrigger: shop.autoDeployTrigger,
      serviceDetails: { url: `https://pagos.${owner}.example.com`, plan: 'starter' },
    };
    if (path === '/v1/owners') return [{ owner: { name: owner } }];
    if (path === '/v1/services') return [{ cursor: '1', service }];
    if (path === '/v1/logs') {
      const lines = logOf(shop.render.at(-1)?.fails ?? false).split('\n');
      return { logs: lines.reverse().map((message) => ({ message })) };
    }
    const rest = path.replace(`/v1/services/${id}`, '');
    if (rest === '') {
      if (method === 'PATCH') shop.autoDeployTrigger = String(body['autoDeployTrigger']);
      return service;
    }
    const describe = (deploy: Deploy) => describeRender(shop, deploy);
    if (method === 'POST' && (rest === '/deploys' || rest === '/rollback')) {
      const previous = shop.render.find((deploy) => deploy.id === body['deployId']);
      const deploy: Deploy = {
        id: `dep-${shop.render.length + 1}${owner.replace(/\W/g, '')}`,
        sha: previous?.sha ?? String(body['commitId']),
        target: 'production',
        branch: 'main',
        createdAt: Date.now(),
        fails: shop.takeFailure(),
        cancelled: false,
      };
      shop.render.push(deploy);
      return describe(deploy);
    }
    if (rest === '/deploys') {
      return shop.render.toReversed().map((deploy) => ({ deploy: describe(deploy) }));
    }
    const deploy = shop.render.find((one) => rest.includes(one.id));
    if (!deploy) return failure(404);
    if (rest.endsWith('/cancel')) deploy.cancelled = true;
    return describe(deploy);
  }

  private npm({ path }: Call): Answer {
    const organization = /^\/-\/org\/([^/]+)\/package$/.exec(path)?.[1];
    if (organization) {
      if (!this.shops.has(organization)) return failure(404);
      const names = ['analitica', 'botones', 'iconos'];
      return Object.fromEntries(names.map((name) => [`@${organization}/${name}`, 'write']));
    }
    const [, owner = '', name = ''] = /^\/@([^/]+)\/([^/]+)\/latest$/.exec(path) ?? [];
    const shop = this.shop(owner);
    return {
      name: `@${owner}/${name}`,
      version: name === 'botones' ? '1.0.0' : '1.1.0',
      gitHead: shop.repository('librerias').commits[name === 'botones' ? 0 : 1]?.sha,
      repository: `github:${owner}/librerias`,
    };
  }
}

function bodyOf(body: unknown): Record<string, unknown> {
  if (body instanceof URLSearchParams) return Object.fromEntries(body);
  return body ? JSON.parse(String(body)) : {};
}

function authorize({ body }: Call): Answer {
  const code = String(body['code']);
  if (!code.startsWith('valido-')) return { error: 'bad_verification_code' };
  return { access_token: code.replace('valido-', 'ghu_') };
}

const describeRepository = (repository: Repository) => ({
  full_name: repository.name,
  private: repository.private,
  archived: false,
  default_branch: 'main',
});

function repositoryAnswer(
  repository: Repository,
  { method, url, rest, body }: { method: string; url: URL; rest: string; body: Call['body'] },
): Answer {
  const { name, commits, tags, branches, files } = repository;
  const find = (ref: string) => {
    const tag = ref.match(/^tags\/(.+)$/)?.[1];
    const sha = tag ? tags.get(tag) : (tags.get(ref) ?? branches.get(ref) ?? ref);
    return commits.findIndex((commit) => commit.sha === sha);
  };
  const describe = ({ sha, message, at }: Commit) => ({
    sha,
    html_url: `https://github.com/${name}/commit/${sha}`,
    commit: { message, committer: { date: iso(at) } },
    parents: [],
  });
  if (rest === '') return describeRepository(repository);
  if (rest === '/branches') return [...branches.keys()].map((branch) => ({ name: branch }));
  if (rest === '/tags') return [...tags].map(([tag, sha]) => ({ name: tag, commit: { sha } }));
  if (rest.startsWith('/branches/')) {
    const sha = branches.get(rest.replace('/branches/', ''));
    return sha ? { commit: { sha } } : failure(404);
  }
  if (rest === '/commits') return commits.toReversed().map(describe);
  if (rest.endsWith('/check-runs')) return { check_runs: [] };
  if (rest.endsWith('/status')) return { state: 'success', total_count: 0 };
  if (rest.startsWith('/commits/')) {
    const commit = commits[find(rest.replace('/commits/', ''))];
    return commit ? describe(commit) : failure(422);
  }
  if (rest.startsWith('/compare/')) {
    const [base = '', head = ''] = rest.replace('/compare/', '').split('...');
    const [from, to] = [find(base), find(head)];
    if (from < 0 || to < 0) return failure(404);
    const found = commits.slice(from + 1, to + 1);
    return {
      status: from === to ? 'identical' : from < to ? 'ahead' : 'behind',
      ahead_by: found.length,
      total_commits: found.length,
      commits: found.map(describe),
    };
  }
  if (rest.startsWith('/contents/')) {
    const file = files[rest.replace('/contents/', '')];
    return file ? JSON.parse(file) : failure(404);
  }
  if (rest.startsWith('/git/ref/heads/')) {
    return branches.has(rest.replace('/git/ref/heads/', '')) ? { ref: rest } : failure(404);
  }
  if (rest.startsWith('/git/commits/')) return { tree: { sha: 'tree' } };
  if (rest === '/git/trees' || rest === '/git/commits') return { sha: shaOf(`${name}/nexus`) };
  if (rest === '/git/refs') {
    const ref = String(body['ref']);
    branches.set(ref.replace('refs/heads/', ''), String(body['sha']));
    return { ref };
  }
  if (rest === '/pulls') {
    const pullRequest = { number: 12, html_url: `https://github.com/${name}/pull/12` };
    return method === 'POST' ? pullRequest : url.searchParams.has('head') ? [] : undefined;
  }
  return undefined;
}

function packageFiles(shop: Shop, query: string): Answer {
  const asked = [...query.matchAll(/(r\d+): repository\(owner: "[^"]+", name: "([^"]+)"\)/g)];
  return {
    data: Object.fromEntries(
      asked.map(([, key = '', name = '']) => {
        const text = shop.repositories.get(name)?.files['package.json'];
        return [key, { object: text ? { text } : null }];
      }),
    ),
  };
}

function snapshot(shop: Shop, body: Call['body']): Answer {
  const { query, variables } = body as { query: string; variables: { name: string } };
  const repository = shop.repositories.get(variables.name);
  if (!repository) return { data: { repository: null } };
  const { files, name, commits } = repository;
  const directory = '.github/workflows/';
  const requested = [...query.matchAll(/(f\d+): object\(expression: "HEAD:([^"]+)"\)/g)].map(
    ([, key = '', path = '']) => [key, path in files ? { text: files[path] } : null],
  );
  const entries = Object.entries(files)
    .filter(([path]) => path.startsWith(directory))
    .map(([path, text]) => ({ name: path.replace(directory, ''), object: { text } }));
  return {
    data: {
      repository: {
        nameWithOwner: name,
        isPrivate: repository.private,
        defaultBranchRef: { name: 'main', target: { oid: commits.at(-1)?.sha } },
        workflows: { entries },
        ...Object.fromEntries(requested),
      },
    },
  };
}

function describeRun(shop: Shop, run: Run) {
  const done = run.cancelled || shop.progress(run.startedAt) === 1;
  const conclusion = run.cancelled ? 'cancelled' : run.fails ? 'failure' : 'success';
  return {
    id: run.id,
    event: run.event,
    status: done ? 'completed' : 'in_progress',
    conclusion: done ? conclusion : null,
    run_attempt: run.attempt,
    head_branch: 'main',
    head_sha: shop.repository(run.repository).branches.get('main'),
    display_title: run.title,
    html_url: `https://github.com/${shop.owner}/${run.repository}/actions/runs/${run.id}`,
    created_at: iso(run.startedAt),
  };
}

function describeJobs(shop: Shop, run: Run) {
  const reached = shop.progress(run.startedAt) * jobs.length;
  return jobs.map(({ name, steps }, index) => {
    const stopped = (run.fails && index > 1) || (run.cancelled && index >= Math.floor(reached));
    const done = stopped || index < Math.floor(reached);
    const running = !done && index === Math.floor(reached);
    const conclusion = stopped ? 'skipped' : run.fails && index === 1 ? 'failure' : 'success';
    const state = {
      status: done ? 'completed' : running ? 'in_progress' : 'queued',
      conclusion: done ? conclusion : null,
      started_at: done || running ? iso(run.startedAt + index * 1_000) : null,
      completed_at: done ? iso(run.startedAt + (index + 1) * 1_000) : null,
    };
    return {
      id: Number(`${run.id}${index}`),
      name,
      ...state,
      steps: steps.map((step) => ({ name: step, ...state })),
    };
  });
}

function vercelState(shop: Shop, deploy: Deploy) {
  if (deploy.cancelled) return 'CANCELED';
  if (shop.progress(deploy.createdAt) < 1) return 'BUILDING';
  return deploy.fails ? 'ERROR' : 'READY';
}

function describeRender(shop: Shop, deploy: Deploy) {
  const progress = shop.progress(deploy.createdAt);
  const finished = progress === 1 && !deploy.fails && !deploy.cancelled;
  if (finished) {
    const newest = shop.render.findLast(
      (one) => shop.progress(one.createdAt) === 1 && !one.fails && !one.cancelled,
    );
    shop.live = newest?.id ?? shop.live;
  }
  const status = deploy.cancelled
    ? 'canceled'
    : progress < 0.6
      ? 'build_in_progress'
      : progress < 1
        ? 'update_in_progress'
        : deploy.fails
          ? 'build_failed'
          : shop.live === deploy.id
            ? 'live'
            : 'deactivated';
  const commit = shop.repository('pagos').commits.find(({ sha }) => sha === deploy.sha);
  return {
    id: deploy.id,
    status,
    createdAt: iso(deploy.createdAt),
    commit: { id: deploy.sha, message: commit?.message },
  };
}

const logOf = (fails: boolean) =>
  [
    'Instalando dependencias',
    'Compilando',
    ...(fails ? ['error: falta un archivo'] : ['Listo']),
  ].join('\n');
