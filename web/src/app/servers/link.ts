import type { EnvironmentName } from '../projects/project-details';

export type Difference = { name: string; change: 'added' | 'changed' | 'removed' };
export type Report = {
  phase: 'unpublished' | 'compared' | 'applying' | 'restarting' | 'finished' | 'failed';
  version?: number;
  total?: number;
  differences?: Difference[];
  restarted?: boolean;
  step?: 'passkey' | 'repository' | 'version' | 'apply' | 'restart';
};
export type Link = {
  id: string;
  status: 'ordered' | 'waiting' | 'approved' | 'working' | 'finished' | 'failed';
  machine: { name: string; user: string; folder: string; system: string; recipient: string } | null;
  report: Report | null;
  place: { componentId: string; environment: EnvironmentName; path: string | null } | null;
  passkey: string | null;
  isGone: boolean;
  secondsLeft: number;
};
type Signer = { id: string; publicKey: string };
export type Preparation = {
  statement: string;
  path: string;
  taken: { isUsed: boolean } | null;
  signers: { name: string; publishes: boolean; signer: Signer }[];
};
export type System = 'linux' | 'windows';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LOOKUP = 10;
const ORDER = 25;
const KEY = 26;
const LINK = /^\/link\/([0-9a-f-]{36})$/;

const encode = (text: string) => new TextEncoder().encode(text);
const isCode = (text: string | null | undefined, length: number): text is string =>
  text?.length === length && [...text].every((letter) => ALPHABET.includes(letter));

export const connectPath = (componentId: string) =>
  `/components/${componentId}/configuration/connect`;

/** The address of a QR that a server has drawn. Its key stays after the #, so it is never sent. */
export function linkIn(text: string) {
  if (!URL.canParse(text)) return null;
  const { origin, pathname, hash } = new URL(text);
  const id = LINK.exec(pathname)?.[1];
  const key = hash.slice(1);
  return origin === location.origin && id && isCode(key, KEY) ? { id, key } : null;
}

/** Whoever pastes it in the server proves it with the half that Nexus never gets. */
export function newOrder() {
  const letters = crypto.getRandomValues(new Uint8Array(ORDER));
  const code = Array.from(letters, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
  return { code, lookup: code.slice(0, LOOKUP) };
}

export const isOrder = (secret: string | null | undefined) => isCode(secret, ORDER);

export function keyOf(secret: string | null | undefined) {
  if (isCode(secret, ORDER)) return secret.slice(LOOKUP);
  return isCode(secret, KEY) ? secret : null;
}

type Order = {
  code: string;
  path: string;
  repository: string;
  system: System;
  /** A server that has nothing published yet does not know where Nexus is. */
  origin?: string | undefined;
};

export function writeOrder({ code, path, repository, system, origin }: Order) {
  const url = `git@github.com:${repository}.git`;
  const grouped = code.match(/.{5}/g)?.join('-');
  const rest = [path, grouped, ...(origin ? ['--nexus', origin] : [])].join(' ');
  if (system === 'linux') {
    return `[ -d ~/nexus-config ] || git clone ${url} ~/nexus-config; ~/nexus-config/install.sh ${rest}`;
  }
  const folder = '"$HOME\\nexus-config"';
  const script = '"$HOME\\nexus-config\\install.ps1"';
  return `if (!(Test-Path ${folder})) { git clone ${url} ${folder} }; powershell -ExecutionPolicy Bypass -File ${script} ${rest}`;
}

/** Tells the server which passkeys to accept, the one that approves it first. */
export async function endorse(
  { statement, signers }: Preparation,
  approver: string,
  key: string | null,
) {
  const chosen = [
    ...signers.filter(({ signer }) => signer.id === approver),
    ...signers.filter(({ signer, publishes }) => publishes && signer.id !== approver),
  ].map(({ signer }) => signer);
  const endorsement = JSON.stringify({ statement, signers: chosen });
  return { endorsement, mac: key && (await authenticate(endorsement, key)) };
}

async function authenticate(text: string, key: string) {
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const imported = await crypto.subtle.importKey('raw', encode(key), algorithm, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', imported, encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

/** Eight letters to compare a passkey by eye with the ones in the terminal. */
export async function shortName({ publicKey }: Signer) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encode(publicKey)));
  const letters = Array.from(bytes.slice(0, 8), (byte) => ALPHABET[byte % 32]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

export type Stage =
  | 'start'
  | 'order'
  | 'question'
  | 'terminal'
  | 'comparing'
  | 'changes'
  | 'applying'
  | 'restarting'
  | 'unpublished'
  | 'finished'
  | 'failed';

/** Where the person is, from what the server and Nexus know. */
export function stageOf(link: Link | undefined, hasKey: boolean): Stage {
  if (!link) return 'start';
  if (link.status === 'ordered') return 'order';
  if (link.status === 'waiting') return 'question';
  if (link.status === 'failed') return 'failed';
  const phase = link.report?.phase;
  if (!phase) return hasKey ? 'comparing' : 'terminal';
  if (phase === 'compared') return link.report?.differences?.length ? 'changes' : 'applying';
  return phase;
}

export const failures = {
  passkey: 'El servidor no acepta esta passkey',
  repository: 'El servidor no puede leer nexus-config',
  version: 'El servidor no acepta esta versión',
  apply: 'No se ha podido escribir',
} as const;
