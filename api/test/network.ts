import { vi } from 'vitest';
import { encodeBase64 } from '../src/security/encoding';

export type Call = { method: string; url: string; headers: Headers; body: string };
export type Reply = unknown | ((call: Call) => unknown);

export const failure = (status: number, body: object = {}) => Response.json(body, { status });

export function answerCalls(calls: Call[], replies: Record<string, Reply>) {
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const call = {
      method,
      url: input,
      headers: new Headers(init.headers),
      body: String(init.body ?? ''),
    };
    calls.push(call);
    const reply = replies[`${method} ${input.split('?')[0]}`];
    if (reply === undefined) throw new TypeError(`Unexpected ${method} ${input}`);
    const answer = await (typeof reply === 'function' ? reply(call) : reply);
    return answer instanceof Response ? answer.clone() : Response.json(answer);
  });
}

export async function pem(kind: 'pkcs1' | 'pkcs8') {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer,
  );
  const [label, bytes] =
    kind === 'pkcs8' ? ['PRIVATE KEY', pkcs8] : ['RSA PRIVATE KEY', pkcs8.slice(26)];
  const lines = encodeBase64(bytes as Uint8Array).match(/.{1,64}/g) ?? [];
  const text = `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
  return { text, publicKey: pair.publicKey };
}
