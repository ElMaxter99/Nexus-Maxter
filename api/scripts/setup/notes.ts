import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const FOLDER = 'nexus-initial-setup';
const HEADER = `Nexus · Primera puesta en marcha
Contiene claves sin cifrar. Pásalas a tu gestor de contraseñas y borra esta carpeta.
`;

/** A copy for the person, outside the repository and readable only by their user. */
export class SetupNotes {
  readonly path: string;
  readonly shownPath: string;
  private readonly directory: string;

  constructor(address: string, home = homedir()) {
    const file = `${new URL(address).host}.txt`;
    this.directory = join(home, FOLDER);
    this.path = join(this.directory, file);
    this.shownPath = `~/${FOLDER}/${file}`;
  }

  get exist() {
    return existsSync(this.path);
  }

  save(entries: Record<string, string>): boolean {
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      chmodSync(this.directory, 0o700);
      const saved = this.exist ? readFileSync(this.path, 'utf8') : '';
      if (this.exist) chmodSync(this.path, 0o600);
      const all = { ...parse(saved), ...entries };
      const lines = Object.entries(all).map(([label, value]) => `${label}: ${value}\n`);
      writeFileSync(this.path, `${HEADER}\n${lines.join('')}`, { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }
}

function parse(text: string): Record<string, string> {
  const entries = text.matchAll(/^([^:\n]+): (.*)$/gm);
  return Object.fromEntries(Array.from(entries, ([, label = '', value = '']) => [label, value]));
}
