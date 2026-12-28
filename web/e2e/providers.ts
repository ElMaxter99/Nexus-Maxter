import { type Commit, SHOP } from './shop';

const organization = { id: 8, login: SHOP.account, type: 'Organization' };
const titles = ['Filtro por precio', 'Fotos más ligeras', 'Aviso de envío gratis', 'Menú nuevo'];

const commitOf = (index: number): Commit => ({
  sha: `${index}f3a9c1d7`,
  html_url: `https://github.com/tienda/web/commit/${index}f3a9c1d7`,
  commit: {
    message: titles[index % titles.length] ?? '',
    committer: { date: new Date(Date.now() - (index + 1) * 5_400_000).toISOString() },
  },
});

const failure = (status: number) => Response.json({}, { status });

const npmPackages: Record<string, string[]> = {
  tienda: ['@tienda/analitica', '@tienda/botones', '@tienda/iconos', '@tienda/precios'],
  'ana-dev': ['@ana-dev/avisos', '@ana-dev/eslint-config', 'lector-tickets'],
};

type Answer = (call: { url: URL; body: string; token: string }) => unknown;

const answers: [RegExp, Answer][] = [
  [/^POST github.com\/login\/oauth\/access_token/, oauth('ghu_demo')],
  [/^POST api.vercel.com\/v2\/oauth\/access_token/, vercelToken],
  [/^GET api.github.com\/app$/, () => ({ slug: 'nexus-demo', client_id: 'Iv1.demo' })],
  [/^GET api.github.com\/user$/, () => ({ id: 7, login: 'ana-dev' })],
  [
    /^GET api.github.com\/user\/installations$/,
    () => ({
      installations: [
        { id: 1, account: { id: 7, login: 'ana-dev', type: 'User' } },
        { id: 2, account: organization },
      ],
    }),
  ],
  [/^GET api.github.com\/user\/memberships/, () => ({ role: 'admin', state: 'active' })],
  [/^DELETE api.github.com\/applications/, () => new Response(null, { status: 204 })],
  [/^POST api.github.com\/app\/installations/, () => ({ token: 'ghs_demo' })],
  [
    /^GET api.github.com\/installation\/repositories$/,
    () => ({ total_count: 6, repositories: [] }),
  ],
  [/^GET api.github.com\/repos\/[^/]+\/[^/]+$/, repository],
  [/\/branches$/, () => ['develop', 'main', 'pruebas'].map((name) => ({ name }))],
  [/\/branches\//, () => ({ commit: { sha: '0f3a9c1d7' } })],
  [/\/commits\//, () => ({ sha: '0f3a9c1d7' })],
  [/\/actions\/workflows$/, () => ({ workflows: [] })],
  [/\/tags$/, () => []],
  [
    /\/compare\//,
    () => ({ status: 'ahead', ahead_by: 3, total_commits: 3, commits: [2, 1, 0].map(commitOf) }),
  ],
  [
    /\/contents\//,
    ({ url }) => ({
      version: '1.0.0',
      ...(url.pathname.includes('/tienda/web/') && {
        dependencies: { '@tienda/botones': '^3.1.0' },
      }),
    }),
  ],
  [/\/check-runs$/, () => ({ total_count: 0, check_runs: [] })],
  [/\/status$/, () => ({ state: 'success', statuses: [] })],
  [
    /^GET api.vercel.com\/v2\/user$/,
    ({ token }) =>
      token === 'vcp_malo' ? failure(403) : { user: { id: 'usr_1', username: 'ana-dev' } },
  ],
  [/^GET api.vercel.com\/v2\/teams$/, () => ({ teams: [] })],
  [
    /^GET api.vercel.com\/v5\/user\/tokens\/current$/,
    ({ token }) => {
      const [, days] = /^vcp_(-?\d+)$/.exec(token) ?? [];
      return { token: days ? { expiresAt: Date.now() + Number(days) * 86_400_000 } : {} };
    },
  ],
  [/^GET api.vercel.com\/v\d+\/projects$/, () => ({ projects: [], pagination: { next: null } })],
  [
    /^GET api.render.com\/v1\/owners$/,
    ({ token }) => (token === 'rnd_mala' ? failure(401) : [{ owner: { name: 'Tienda' } }]),
  ],
  [/^GET api.render.com\/v1\/services$/, () => []],
  [
    /^GET registry.npmjs.org\/-\/org\//,
    ({ url }) => {
      const packages = npmPackages[url.pathname.split('/')[3] ?? ''];
      return packages ? Object.fromEntries(packages.map((name) => [name, 'write'])) : failure(404);
    },
  ],
  [
    /^GET registry.npmjs.org\//,
    ({ url }) => ({
      name: decodeURIComponent(url.pathname.split('/')[1] ?? ''),
      version: '1.0.0',
      gitHead: '0f3a9c1d7',
      repository: 'github:tienda/librerias',
    }),
  ],
  [
    /^POST api.telegram.org\/bot[^/]+\/getMe$/,
    ({ url }) =>
      url.pathname.includes('valido')
        ? {
            ok: true,
            result: {
              id: 1,
              username: 'nexus_demo_bot',
              first_name: 'Nexus',
              can_join_groups: false,
            },
          }
        : failure(401),
  ],
  [
    /^POST api.telegram.org\/bot[^/]+\/getMyShortDescription$/,
    () => ({ ok: true, result: { short_description: 'Avisos de Nexus' } }),
  ],
  [
    /^POST api.telegram.org\/bot[^/]+\/getMyDescription$/,
    () => ({ ok: true, result: { description: 'Te avisa cuando falla un despliegue.' } }),
  ],
  [
    /^POST api.telegram.org\/bot[^/]+\/getUserProfilePhotos$/,
    () => ({ ok: true, result: { photos: [] } }),
  ],
  [/^POST api.telegram.org/, () => ({ ok: true, result: true })],
  [/^POST web.push.apple.com/, () => new Response(null, { status: 201 })],
  [
    /^POST api.resend.com/,
    ({ token }) =>
      token === 're_unverified'
        ? Response.json({ name: 'validation_error' }, { status: 403 })
        : { id: 'demo' },
  ],
];

/** Stands in for GitHub, Vercel, Render, npm, Telegram and Resend, with a made-up shop. */
export function answerProviders(onMail: (address: string, text: string) => void) {
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = String(init?.body ?? '');
    const token = (new Headers(init?.headers).get('authorization') ?? '').replace('Bearer ', '');
    const place = `${method} ${url.host}${url.pathname}`;
    const [, answer] = answers.find(([pattern]) => pattern.test(place)) ?? [];
    if (!answer) throw new Error(`Unexpected ${place}`);
    if (url.host === 'api.resend.com' && token !== 're_unverified') {
      const { to, text } = JSON.parse(body);
      onMail(to[0], text);
    }
    const reply = answer({ url, body, token });
    return reply instanceof Response ? reply : Response.json(reply);
  };
}

function oauth(token: string): Answer {
  return ({ body }) =>
    body.includes('valido') ? { access_token: token } : { error: 'bad_verification_code' };
}

function vercelToken({ body }: { body: string }) {
  if (!body.includes('valido')) return Response.json({ error: 'invalid_grant' }, { status: 400 });
  return { access_token: 'demo', installation_id: 'icfg_1', team_id: null };
}

function repository({ url }: { url: URL }) {
  return {
    full_name: url.pathname.replace('/repos/', ''),
    private: true,
    archived: false,
    default_branch: 'main',
  };
}
