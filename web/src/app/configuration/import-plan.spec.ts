import type { Configuration, Variable } from './configuration';
import { planFiles, planImport } from './import-plan';

const configurationWith = (variables: Variable[], declared = true): Configuration => ({
  repository: 'acme/nexus-config',
  path: 'tienda/api/pre',
  recipients: { recovery: 'age1' },
  published: null,
  unsigned: false,
  declared,
  files: {},
  variables,
  missing: [],
});
const rules = { secret: false, file: false, hidden: false, required: true };
const values = (entries: Record<string, string>) => new Map(Object.entries(entries));
const kinds = (plan: ReturnType<typeof planImport>) =>
  Object.fromEntries(plan.map(({ name, kind }) => [name, kind]));

it('takes anything that is not clearly harmless for a secret', () => {
  const plan = planImport(
    values({
      API_PORT: '3303',
      LOG_LEVEL: 'debug',
      EMPTY: '',
      CORS_ORIGINS: 'https://radar.example,http://localhost:4200',
      JWT_KEY_PATH: 'certs/jwt.key',
      HOOK: 'https://avisos.example/ejemplo',
      SUPPORT_NAME: 'Equipo Radar',
      SESSION_SECRET: '1',
      CERTIFICATE: 'a\nb',
    }),
    configurationWith([], false),
    'pre',
    { SUPPORT_NAME: 'value', CERTIFICATE: 'value' },
  );
  expect(kinds(plan)).toEqual({
    API_PORT: 'value',
    LOG_LEVEL: 'value',
    EMPTY: 'value',
    CORS_ORIGINS: 'value',
    JWT_KEY_PATH: 'value',
    HOOK: 'secret',
    SUPPORT_NAME: 'value',
    SESSION_SECRET: 'secret',
    CERTIFICATE: 'secret',
  });
  expect(plan.filter(({ fixed }) => fixed).map(({ name }) => name)).toEqual(['CERTIFICATE']);
});

it('follows what the application declares and what is already there', () => {
  const plan = planImport(
    values({ SAME: '1', OTHER: '2', KEY: 'abc', NO_KEY: '' }),
    configurationWith([
      { name: 'SAME', kind: 'value', value: '1', change: null, rules },
      { name: 'OTHER', kind: 'value', value: '1', change: null, rules },
      { name: 'KEY', kind: 'secret', change: null, rules: { ...rules, secret: true } },
      { name: 'NO_KEY', kind: 'none', change: null, rules: { ...rules, secret: true } },
    ]),
    'pre',
    { KEY: 'value' },
  );
  expect(plan.map(({ name, kind, state }) => [name, kind, state])).toEqual([
    ['SAME', 'value', 'same'],
    ['OTHER', 'value', 'changed'],
    ['KEY', 'secret', 'changed'],
    ['NO_KEY', 'secret', 'empty'],
  ]);
});

it('never shows again the encryption key, nor the database of PRO', () => {
  const entries = values({ ENCRYPTION_KEY: 'x', MONGO_DOCKER_URI: 'y', ORS_API_KEY: 'z' });
  const hidden = (environment: 'pre' | 'pro') =>
    planImport(entries, configurationWith([]), environment)
      .filter((candidate) => candidate.hidden)
      .map(({ name }) => name);
  expect(hidden('pre')).toEqual(['ENCRYPTION_KEY']);
  expect(hidden('pro')).toEqual(['ENCRYPTION_KEY', 'MONGO_DOCKER_URI']);
});

it('asks for the files that the application needs', () => {
  const entries = values({ JWT_PRIVATE_KEY_PATH: './certs/jwt.key', CACHE_PATH: '/tmp/cache' });
  expect(planFiles(entries, configurationWith([], false))).toEqual([
    { name: 'JWT_PRIVATE_KEY', isKnown: false, hidden: false },
  ]);
  const declared = configurationWith([
    { name: 'TLS', kind: 'secret', change: null, rules: { ...rules, secret: true, file: true } },
  ]);
  expect(planFiles(entries, declared)).toEqual([{ name: 'TLS', isKnown: true, hidden: false }]);
});
