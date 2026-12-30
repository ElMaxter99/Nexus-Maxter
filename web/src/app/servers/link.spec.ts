import { describe, expect, it } from 'vitest';
import {
  endorse,
  isOrder,
  keyOf,
  type Link,
  linkIn,
  newOrder,
  shortName,
  stageOf,
  writeOrder,
} from './link';

const ID = '0b7c1d0e-1111-4222-8333-444455556666';
const KEY = '7Q2MX94TBH3WPC9RVA6KD8E5ZZ';
const ORDER = '7KQ2MX94TBH3WPC9RVA6KD8E5';
const signer = (id: string) => ({ id, publicKey: `clave-${id}` });

describe('link of a server', () => {
  it('only reads the QR of this Nexus', () => {
    expect(linkIn(`${location.origin}/link/${ID}#${KEY}`)).toEqual({ id: ID, key: KEY });
    expect(linkIn(`https://otro.example/link/${ID}#${KEY}`)).toBeNull();
    expect(linkIn(`${location.origin}/link/${ID}#corta`)).toBeNull();
    expect(linkIn(`${location.origin}/approve#${KEY}`)).toBeNull();
    expect(linkIn('hola')).toBeNull();
  });

  it('keeps half of the order out of Nexus', () => {
    const { code, lookup } = newOrder();
    expect(isOrder(code)).toBe(true);
    expect(code.startsWith(lookup)).toBe(true);
    expect(keyOf(code)).toBe(code.slice(10));
    expect(keyOf(KEY)).toBe(KEY);
    expect(keyOf('')).toBeNull();
  });

  it('writes the order for each system', () => {
    const order = { code: ORDER, path: 'radar/api/pre', repository: 'acme/nexus-config' };
    expect(writeOrder({ ...order, system: 'linux' })).toBe(
      '[ -d ~/nexus-config ] || git clone git@github.com:acme/nexus-config.git ~/nexus-config; ~/nexus-config/install.sh radar/api/pre 7KQ2M-X94TB-H3WPC-9RVA6-KD8E5',
    );
    const windows = writeOrder({ ...order, system: 'windows', origin: 'https://nexus.example' });
    expect(windows).toContain('install.ps1" radar/api/pre 7KQ2M-X94TB-H3WPC-9RVA6-KD8E5 --nexus');
  });

  it('endorses who approves and who published', async () => {
    const signers = [
      { name: 'Mac', publishes: true, signer: signer('mac') },
      { name: 'Llave', publishes: false, signer: signer('usb') },
      { name: 'iPhone', publishes: false, signer: signer('iphone') },
    ];
    const preparation = { statement: '{}', path: 'a/b/pre', taken: null, signers };
    const { endorsement, mac } = await endorse(preparation, 'iphone', KEY);
    expect(JSON.parse(endorsement)).toEqual({
      statement: '{}',
      signers: [signer('iphone'), signer('mac')],
    });
    expect(mac).toBe('fIltNw/+IlQ7tTfMd5/nrMpxaZkAk3jIBdxt8e1aai4=');
    expect((await endorse(preparation, 'mac', null)).mac).toBeNull();
  });

  it('names a passkey as the terminal does', async () => {
    expect(await shortName(signer('mac'))).toBe('P9DC-WMCF');
  });

  it('knows what comes next', () => {
    const link = (status: Link['status'], report: Link['report'] = null) =>
      ({ status, report }) as Link;
    const differences = [{ name: 'PORT', change: 'changed' as const }];
    expect(stageOf(undefined, true)).toBe('start');
    expect(stageOf(link('ordered'), true)).toBe('order');
    expect(stageOf(link('waiting'), true)).toBe('question');
    expect(stageOf(link('approved'), true)).toBe('comparing');
    expect(stageOf(link('approved'), false)).toBe('terminal');
    expect(stageOf(link('working', { phase: 'compared', differences }), true)).toBe('changes');
    expect(stageOf(link('working', { phase: 'compared', differences: [] }), true)).toBe('applying');
    expect(stageOf(link('failed', { phase: 'failed' }), true)).toBe('failed');
  });
});
