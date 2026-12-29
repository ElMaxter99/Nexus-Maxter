const recipient = 'age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p';

const environment = (name: string, version: string) => ({
  name,
  branch: name === 'pre' ? 'develop' : 'main',
  url: null,
  deployed: {
    version,
    number: 40,
    commit: 'a1b2c3d',
    title: 'Precios',
    at: '2026-12-28T19:00:00Z',
  },
  available: { version, commit: 'a1b2c3d' },
  state: { kind: 'upToDate' },
  lastStatus: 'succeeded',
  checkedAt: new Date().toISOString(),
  checkFailure: null,
});

export const component = {
  id: 'c1',
  name: 'API',
  target: 'server',
  repository: 'acme/radar-api',
  project: { id: 'p1', name: 'GasolinaRadar' },
  state: { kind: 'upToDate' },
  approval: null,
  checkFailure: null,
  versionSource: null,
  environments: [environment('pre', 'v1.30.0'), environment('pro', 'v1.29.3')],
  deployments: [],
};

export const value = (name: string, text: string, more = {}) => ({
  name,
  kind: 'value',
  value: text,
  change: null,
  ...more,
});
export const secret = (name: string, more = {}) => ({
  name,
  kind: 'secret',
  hidden: false,
  change: null,
  ...more,
});

const describe = (
  environment: string,
  version: number,
  variables: object[],
  missing: string[],
) => ({
  repository: 'acme/nexus-config',
  path: `radar/api/${environment}`,
  recipients: { server: recipient, personal: recipient, recovery: recipient, viewer: recipient },
  published: {
    version,
    createdAt: '2026-12-20T17:20:00Z',
    fingerprint: `${environment}-${version}`,
  },
  unsigned: false,
  declared: true,
  files: {},
  variables,
  missing,
});

export const pre = describe(
  'pre',
  12,
  [
    value('API_PORT', '3303'),
    value('CORS_ORIGINS', 'https://pre.radar.example'),
    secret('ENCRYPTION_KEY', { hidden: true }),
    value('LOG_LEVEL', 'debug'),
    secret('MONGO_DOCKER_URI'),
    secret('ORS_API_KEY'),
    secret('REDIS_URL'),
    value('ROUTE_PREVIEW_BASE_URL', 'https://rutas.example'),
  ],
  [],
);
export const pro = describe(
  'pro',
  9,
  [
    value('API_PORT', '3303'),
    value('CORS_ORIGINS', 'https://radar.example'),
    secret('ENCRYPTION_KEY', { hidden: true }),
    value('LOG_LEVEL', 'info'),
    secret('MONGO_DOCKER_URI', { hidden: true }),
    secret('ORS_API_KEY'),
    {
      name: 'REDIS_URL',
      kind: 'none',
      change: null,
      rules: { secret: true, file: false, hidden: false, required: true },
    },
  ],
  ['REDIS_URL'],
);

export const changedPre = {
  ...pre,
  variables: pre.variables.map((variable) => {
    const { name } = variable as { name: string };
    if (name === 'LOG_LEVEL') return value(name, 'info', { change: 'changed', previous: 'debug' });
    if (name === 'ORS_API_KEY') return secret(name, { change: 'changed', previous: null });
    return variable;
  }),
};

const version = (number: number, createdAt: string, changed: string[]) => ({
  commit: `${number}`.padStart(40, '0'),
  author: 'ana',
  version: number,
  createdAt,
  changed,
});
export const versions = [
  version(12, '2026-12-20T17:20:00Z', ['CORS_ORIGINS']),
  version(11, '2026-12-02T09:12:00Z', ['REDIS_URL']),
  version(10, '2026-11-03T18:45:00Z', ['API_PORT', 'LOG_LEVEL', 'ORS_API_KEY']),
];

const path = '/components/c1/configuration';
export const configured = {
  'GET /components/c1': component,
  [`GET ${path}/pre`]: pre,
  [`GET ${path}/pro`]: pro,
  [`GET ${path}/pre/secrets`]: { ORS_API_KEY: 'cifrado', ENCRYPTION_KEY: 'cifrado' },
  [`GET ${path}/pre/versions`]: versions,
  [`GET ${path}/pro/versions`]: versions,
};
