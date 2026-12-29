import { armor, Decrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { type Configuration, changeDates, compare, listed, type Variable } from './configuration';
import { encryptSecret, writeManifest } from './sealing';

const configurationWith = (
  variables: Variable[],
  changes: Partial<Configuration> = {},
): Configuration => ({
  repository: 'acme/nexus-config',
  path: 'tienda/api/pre',
  recipients: { recovery: 'age1' },
  published: null,
  unsigned: false,
  declared: true,
  files: {},
  variables,
  missing: [],
  ...changes,
});
const value = (name: string, text: string): Variable => ({
  name,
  kind: 'value',
  value: text,
  change: null,
});
const secret = (name: string, hidden = false): Variable => ({
  name,
  kind: 'secret',
  hidden,
  change: null,
});

describe('a secret', () => {
  async function people() {
    const names = ['server', 'personal', 'recovery', 'viewer'] as const;
    const identities = await Promise.all(names.map(() => generateX25519Identity()));
    const keys = await Promise.all(identities.map((identity) => identityToRecipient(identity)));
    const [server = '', personal = '', recovery = '', viewer = ''] = keys;
    return { identities, recipients: { server, personal, recovery, viewer } };
  }

  async function open(text: string, identity: string) {
    const decrypter = new Decrypter();
    decrypter.addIdentity(identity);
    return decrypter.decrypt(armor.decode(text), 'text').catch(() => null);
  }

  it('is opened by everyone who has to read it', async () => {
    const { identities, recipients } = await people();
    const sealed = await encryptSecret('línea 1\nlínea 2', recipients, false);
    expect(sealed).toMatch(/^-----BEGIN AGE ENCRYPTED FILE-----\n[A-Za-z0-9+/=\n]+\n-----END AGE/);
    expect(sealed.endsWith('-----END AGE ENCRYPTED FILE-----\n')).toBe(true);
    const opened = await Promise.all(identities.map((identity) => open(sealed, identity)));
    expect(opened).toEqual(Array(4).fill('línea 1\nlínea 2'));
  });

  it('is never opened from Nexus when it is hidden', async () => {
    const { identities, recipients } = await people();
    const sealed = await encryptSecret('clave', recipients, true);
    const opened = await Promise.all(identities.map((identity) => open(sealed, identity)));
    expect(opened).toEqual(['clave', 'clave', 'clave', null]);
  });

  it('is not saved while the environment has no key', async () => {
    const { recipients } = await people();
    const { server: _, ...rest } = recipients;
    await expect(encryptSecret('clave', rest, false)).rejects.toThrow();
  });
});

describe('the manifest', () => {
  it('describes exactly what will be published', async () => {
    const configuration = configurationWith(
      [
        value('LOG_LEVEL', 'info'),
        secret('ORS_API_KEY'),
        value('API_PORT', '3303'),
        secret('ENCRYPTION_KEY', true),
        { name: 'REDIS_URL', kind: 'none', change: 'removed' },
      ],
      { published: { version: 12, createdAt: '2026-12-01T10:00:00Z', fingerprint: 'f' } },
    );
    const secrets = { ORS_API_KEY: 'uno', ENCRYPTION_KEY: 'dos' };
    const now = new Date('2026-12-28T20:04:00Z');
    const manifest = JSON.parse(await writeManifest(configuration, secrets, now));
    expect(manifest).toEqual({
      format: 1,
      path: 'tienda/api/pre',
      version: 13,
      createdAt: '2026-12-28T20:04:00.000Z',
      files: {
        'config.env': await sha256('API_PORT=3303\nLOG_LEVEL=info\n'),
        'secrets/ENCRYPTION_KEY.age': await sha256('dos'),
        'secrets/ORS_API_KEY.age': await sha256('uno'),
      },
      hidden: ['ENCRYPTION_KEY'],
    });
  });

  it('starts at the first version', async () => {
    const manifest = JSON.parse(await writeManifest(configurationWith([]), {}));
    expect(manifest).toMatchObject({ version: 1, files: {}, hidden: [] });
  });
});

describe('the list', () => {
  it('leaves out what is optional and has no value', () => {
    const none = (name: string, change: Variable['change'] = null): Variable => ({
      name,
      kind: 'none',
      change,
    });
    const configuration = configurationWith(
      [value('A', '1'), none('B'), none('C'), none('D', 'removed')],
      { missing: ['C'] },
    );
    expect(listed(configuration).map(({ name }) => name)).toEqual(['A', 'C', 'D']);
  });

  it('knows when each variable changed for the last time', () => {
    const version = (number: number, changed: string[]) => ({
      commit: `${number}`,
      author: 'ana',
      version: number,
      createdAt: `2026-12-0${number}`,
      changed,
    });
    const dates = changeDates([version(3, ['A']), version(2, ['A', 'B']), version(1, ['C'])]);
    expect([...dates.values()]).toEqual(['2026-12-03', '2026-12-02', '2026-12-01']);
  });
});

it('compares what each environment has', () => {
  const pre = configurationWith([
    value('PORT', '1'),
    value('LEVEL', 'debug'),
    secret('KEY'),
    secret('REDIS'),
  ]);
  const pro = configurationWith([value('PORT', '1'), value('LEVEL', 'info'), secret('KEY')]);
  expect(compare(pre, pro).map(({ name, state }) => [name, state])).toEqual([
    ['LEVEL', 'different'],
    ['REDIS', 'missingInPro'],
    ['KEY', 'secret'],
    ['PORT', 'same'],
  ]);
});

async function sha256(content: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
