import type { Template } from './template';

const MARK = /^# Nexus · ([a-z]+)@(\d+) · ([0-9a-f]{16})\n/;

export type Mark = { template: string; version: number; edited: boolean };

export async function sign({ id, version }: Pick<Template, 'id' | 'version'>, content: string) {
  return `# Nexus · ${id}@${version} · ${await fingerprint(content)}\n${content}`;
}

export async function readMark(content: string): Promise<Mark | null> {
  const text = content.replaceAll('\r\n', '\n');
  const match = MARK.exec(text);
  if (!match) return null;
  const [line, template = '', version, expected] = match;
  const edited = (await fingerprint(text.slice(line.length))) !== expected;
  return { template, version: Number(version), edited };
}

export async function fingerprint(content: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(bytes).subarray(0, 8), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
