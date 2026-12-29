import { generateX25519Identity, identityToRecipient } from 'age-encryption';
import { digest } from '../configuration/sealing';
import { openText, sealText } from './age';
import { writeCodePdf } from './code-pdf';
import { placesText } from './hideouts';
import { countSecrets, hiddenSecrets, rotate, type VaultContents } from './rotation';

const person = async () => {
  const identity = await generateX25519Identity();
  return { identity, recipient: await identityToRecipient(identity) };
};

async function setUp() {
  const [server, code, viewer, newCode] = await Promise.all([
    person(),
    person(),
    person(),
    person(),
  ]);
  const readers = [server.recipient, code.recipient];
  const contents: VaultContents = {
    repository: 'acme/nexus-config',
    commit: 'c1',
    recipients: { recovery: code.recipient, viewer: viewer.recipient },
    environments: [
      {
        path: 'radar/api/pre',
        server: server.recipient,
        version: 4,
        files: { 'config.env': 'abc', 'secrets/ORS_API_KEY.age': 'viejo' },
        hidden: ['ENCRYPTION_KEY'],
        secrets: {
          ENCRYPTION_KEY: await sealText('oculta', readers),
          ORS_API_KEY: await sealText('visible', [...readers, viewer.recipient]),
        },
      },
    ],
    drafts: [
      {
        componentId: 'c1',
        environment: 'pre',
        path: 'radar/api/pre',
        server: server.recipient,
        updatedAt: '2026-12-29T20:00:00.000Z',
        secrets: { JWT_KEY: { value: await sealText('borrador', readers), hidden: true } },
      },
    ],
  };
  return { server, code, viewer, newCode, contents };
}

describe('changing the code', () => {
  it('leaves every secret to the new keys and signs all of it at once', async () => {
    const { server, code, viewer, newCode, contents } = await setUp();
    let advanced = 0;
    const { request, batch } = await rotate(
      contents,
      {
        identity: code.identity,
        recovery: newCode.recipient,
        viewer: viewer.recipient,
        written: new Map(),
      },
      () => {
        advanced += 1;
      },
    );
    expect(advanced).toBe(countSecrets(contents));
    const [environment] = request.environments;
    const { ENCRYPTION_KEY = '', ORS_API_KEY = '' } = environment?.secrets ?? {};
    expect(await openText(ENCRYPTION_KEY, newCode.identity)).toBe('oculta');
    expect(await openText(ENCRYPTION_KEY, server.identity)).toBe('oculta');
    await expect(openText(ENCRYPTION_KEY, viewer.identity)).rejects.toThrow();
    await expect(openText(ORS_API_KEY, code.identity)).rejects.toThrow();
    expect(await openText(ORS_API_KEY, viewer.identity)).toBe('visible');
    const draft = request.drafts[0]?.secrets['JWT_KEY'] ?? '';
    expect(await openText(draft, newCode.identity)).toBe('borrador');

    expect(JSON.parse(environment?.manifest ?? '')).toMatchObject({
      version: 5,
      files: { 'config.env': 'abc', 'secrets/ORS_API_KEY.age': await digest(ORS_API_KEY) },
      hidden: ['ENCRYPTION_KEY'],
    });
    expect(JSON.parse(batch)).toEqual({
      format: 1,
      recovery: newCode.recipient,
      viewer: viewer.recipient,
      manifests: [await digest(environment?.manifest ?? '')],
    });
  });

  it('needs the hidden ones typed again without the old code', async () => {
    const { viewer, newCode, contents } = await setUp();
    const hidden = hiddenSecrets(contents);
    expect(hidden.map(({ name }) => name)).toEqual(['ENCRYPTION_KEY', 'JWT_KEY']);
    const keys = {
      identity: viewer.identity,
      recovery: newCode.recipient,
      viewer: viewer.recipient,
    };
    const advance = () => {};
    await expect(rotate(contents, { ...keys, written: new Map() }, advance)).rejects.toThrow();
    const written = new Map(hidden.map(({ id, name }) => [id, `${name} nueva`]));
    const { request } = await rotate(contents, { ...keys, written }, advance);
    const sealed = request.environments[0]?.secrets['ENCRYPTION_KEY'] ?? '';
    expect(await openText(sealed, newCode.identity)).toBe('ENCRYPTION_KEY nueva');
  });
});

describe('the paper with the code', () => {
  it('has every group and points to where each part starts', () => {
    const pdf = writeCodePdf('7KQ2MX94TBH3WPC9RVA6JD5FN01YE2', 'nexus.example', new Date());
    for (const group of ['7KQ2M', 'X94TB', '01YE2']) expect(pdf).toContain(`(${group})`);
    const table = Number(/startxref\n(\d+)/.exec(pdf)?.[1]);
    expect(pdf.slice(table, table + 4)).toBe('xref');
    const offsets = [...pdf.matchAll(/^(\d{10}) 00000 n $/gm)].map(([, offset]) => Number(offset));
    offsets.forEach((offset, index) => {
      expect(pdf.slice(offset).startsWith(`${index + 1} 0 obj`)).toBe(true);
    });
  });

  it('says where it is kept', () => {
    expect(placesText(['paper', 'manager'])).toBe('Gestor y papel');
    expect(placesText(['usb', 'other', 'paper'])).toBe('Papel, USB y otro sitio');
  });
});
