import { armor, Decrypter, Encrypter } from 'age-encryption';

export async function openText(armored: string, ...identities: string[]) {
  const decrypter = new Decrypter();
  for (const identity of identities) decrypter.addIdentity(identity);
  return decrypter.decrypt(armor.decode(armored), 'text');
}

export async function sealText(text: string, recipients: Iterable<string>) {
  const encrypter = new Encrypter();
  for (const recipient of new Set(recipients)) encrypter.addRecipient(recipient);
  const armored = armor.encode(await encrypter.encrypt(text));
  return armored.endsWith('\n') ? armored : `${armored}\n`;
}
