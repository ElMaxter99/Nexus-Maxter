import { sealText } from '../vault/age';
import { type Configuration, isSet, nextVersion, type Recipients } from './configuration';

/** Encrypted here, so that Nexus never receives the value. */
export async function encryptSecret(value: string, recipients: Recipients, hidden: boolean) {
  const { server, personal, recovery, viewer } = recipients;
  if (!server) throw new Error('The environment has no key');
  const readers = [server, personal, recovery, hidden ? undefined : viewer];
  return sealText(
    value,
    readers.filter((reader) => reader !== undefined),
  );
}

/** What the server will check before using the configuration, exactly as it is signed. */
export async function writeManifest(
  configuration: Configuration,
  secrets: Record<string, string>,
  now = new Date(),
) {
  const variables = configuration.variables.filter(isSet).toSorted(byName);
  const lines = variables
    .filter(({ kind }) => kind === 'value')
    .map(({ name, value }) => `${name}=${value}\n`);
  const files: Record<string, string> =
    lines.length > 0 ? { 'config.env': await digest(lines.join('')) } : {};
  return writeSignedManifest({
    path: configuration.path,
    version: nextVersion(configuration),
    files,
    secrets,
    hidden: variables.filter(({ hidden }) => hidden).map(({ name }) => name),
    now,
  });
}

export async function writeSignedManifest({
  path,
  version,
  files,
  secrets,
  hidden,
  now,
}: {
  path: string;
  version: number;
  /** The digests of what is not a secret. */
  files: Record<string, string>;
  secrets: Record<string, string>;
  hidden: string[];
  now: Date;
}) {
  const sealed = await Promise.all(
    Object.entries(secrets)
      .toSorted(([one], [other]) => (one < other ? -1 : 1))
      .map(async ([name, content]) => [`secrets/${name}.age`, await digest(content)] as const),
  );
  const manifest = {
    format: 1,
    path,
    version,
    createdAt: now.toISOString(),
    files: { ...files, ...Object.fromEntries(sealed) },
    hidden,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

const byName = ({ name: one }: { name: string }, { name: other }: { name: string }) =>
  one < other ? -1 : 1;

export async function digest(content: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
