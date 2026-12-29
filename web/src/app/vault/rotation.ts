import type { Recipients } from '../configuration/configuration';
import { digest, writeSignedManifest } from '../configuration/sealing';
import type { EnvironmentName } from '../projects/project-details';
import { openText, sealText } from './age';

export type VaultContents = {
  repository: string;
  commit: string;
  recipients: Recipients;
  environments: {
    path: string;
    server?: string;
    version: number;
    files: Record<string, string>;
    hidden: string[];
    secrets: Record<string, string>;
  }[];
  drafts: {
    componentId: string;
    environment: EnvironmentName;
    path: string;
    server?: string;
    updatedAt: string;
    secrets: Record<string, { value: string; hidden: boolean }>;
  }[];
};
export type NewKeys = {
  /** What opens the secrets now: the code, or the key of a passkey. */
  identity: string;
  recovery: string;
  viewer: string | null;
  /** The hidden secrets typed again, when there is no code to open them. */
  written: ReadonlyMap<string, string>;
};
export type HiddenSecret = { id: string; path: string; name: string };

export const secretId = (path: string, name: string) => `${path}/${name}`;

export const countSecrets = ({ environments, drafts }: VaultContents) =>
  [...environments, ...drafts].reduce(
    (total, { secrets }) => total + Object.keys(secrets).length,
    0,
  );

export function hiddenSecrets({ environments, drafts }: VaultContents): HiddenSecret[] {
  const found = new Map<string, HiddenSecret>();
  const add = (path: string, name: string) => {
    const id = secretId(path, name);
    found.set(id, { id, path, name });
  };
  for (const { path, hidden, secrets } of environments) {
    for (const name of hidden) if (name in secrets) add(path, name);
  }
  for (const { path, secrets } of drafts) {
    for (const [name, { hidden }] of Object.entries(secrets)) if (hidden) add(path, name);
  }
  return [...found.values()].toSorted((one, other) => (one.id < other.id ? -1 : 1));
}

/** Encrypts everything for the new keys and leaves a single text to sign for all of it. */
export async function rotate(
  { commit, recipients, environments, drafts }: VaultContents,
  { identity, recovery, viewer, written }: NewKeys,
  advance: () => void,
  now = new Date(),
) {
  const seal = async (
    { path, server }: { path: string; server?: string },
    name: string,
    armored: string,
    hidden: boolean,
  ) => {
    if (!server) throw new Error('The environment has no key');
    const value = written.get(secretId(path, name)) ?? (await openText(armored, identity));
    const readers = [server, recipients.personal, recovery, hidden ? null : viewer];
    const sealed = await sealText(value, readers.filter((reader) => !!reader) as string[]);
    advance();
    return sealed;
  };

  const sealedEnvironments = [];
  for (const environment of environments) {
    const { path, version, files, hidden } = environment;
    const secrets: Record<string, string> = {};
    for (const [name, armored] of Object.entries(environment.secrets)) {
      secrets[name] = await seal(environment, name, armored, hidden.includes(name));
    }
    const config = files['config.env'];
    const manifest = await writeSignedManifest({
      path,
      version: version + 1,
      files: config ? { 'config.env': config } : {},
      secrets,
      hidden,
      now,
    });
    sealedEnvironments.push({ path, manifest, secrets });
  }
  const sealedDrafts = [];
  for (const draft of drafts) {
    const { componentId, environment, updatedAt } = draft;
    const secrets: Record<string, string> = {};
    for (const [name, { value, hidden }] of Object.entries(draft.secrets)) {
      secrets[name] = await seal(draft, name, value, hidden);
    }
    sealedDrafts.push({ componentId, environment, updatedAt, secrets });
  }
  const manifests = await Promise.all(sealedEnvironments.map(({ manifest }) => digest(manifest)));
  return {
    request: { commit, recovery, viewer, environments: sealedEnvironments, drafts: sealedDrafts },
    batch: JSON.stringify({ format: 1, recovery, viewer, manifests }),
  };
}

export type Rotated = Awaited<ReturnType<typeof rotate>>;
