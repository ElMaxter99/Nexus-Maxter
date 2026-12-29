import { armor, Encrypter } from 'age-encryption';
import { type Configuration, isSet, nextVersion, type Recipients } from './configuration';

/** Encrypted here, so that Nexus never receives the value. */
export async function encryptSecret(value: string, recipients: Recipients, hidden: boolean) {
  const { server, personal, recovery, viewer } = recipients;
  if (!server) throw new Error('The environment has no key');
  const encrypter = new Encrypter();
  for (const recipient of new Set([server, personal, recovery, hidden ? undefined : viewer])) {
    if (recipient) encrypter.addRecipient(recipient);
  }
  const armored = armor.encode(await encrypter.encrypt(value));
  return armored.endsWith('\n') ? armored : `${armored}\n`;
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
  const contents = [
    ...(lines.length > 0 ? [['config.env', lines.join('')] as const] : []),
    ...Object.entries(secrets)
      .map(([name, content]) => [`secrets/${name}.age`, content] as const)
      .toSorted(([one], [other]) => (one < other ? -1 : 1)),
  ];
  const files = await Promise.all(
    contents.map(async ([path, content]) => [path, await digest(content)] as const),
  );
  const manifest = {
    format: 1,
    path: configuration.path,
    version: nextVersion(configuration),
    createdAt: now.toISOString(),
    files: Object.fromEntries(files),
    hidden: variables.filter(({ hidden }) => hidden).map(({ name }) => name),
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

const byName = ({ name: one }: { name: string }, { name: other }: { name: string }) =>
  one < other ? -1 : 1;

async function digest(content: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
