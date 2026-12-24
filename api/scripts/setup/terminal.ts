import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const ALTERNATE_SCREEN = '\x1b[?1049h\x1b[H';
const MAIN_SCREEN = '\x1b[?1049l';
const openers: Partial<Record<NodeJS.Platform, [string, ...string[]]>> = {
  darwin: ['open'],
  win32: ['rundll32', 'url.dll,FileProtocolHandler'],
};

/** A problem the person can solve: it is shown without a stack trace. */
export class SetupError extends Error {}

export const say = (text = '') => console.log(text);
export const done = (text: string) => console.log(`✓ ${text}`);
export const pending = (text: string) => console.log(`○ ${text}`);

export async function ask(question: string, { hidden = false } = {}): Promise<string> {
  const silent = new Writable({ write: (_chunk, _encoding, callback) => callback() });
  const terminal = createInterface({
    input: process.stdin,
    output: hidden ? silent : process.stdout,
    terminal: true,
  });
  terminal.on('SIGINT', leave).on('close', leave);
  if (hidden) process.stdout.write(`${question}: `);
  const answer = await terminal.question(hidden ? '' : `${question}: `);
  terminal.off('close', leave).close();
  if (hidden) process.stdout.write('\n');
  return answer.trim();
}

/** Ctrl+C and Ctrl+D. */
function leave() {
  process.stdout.write(`${MAIN_SCREEN}\n`);
  process.exit(130);
}

export async function confirm(question: string): Promise<boolean> {
  for (;;) {
    const answer = (await ask(`${question} (s/n)`)).toLowerCase();
    if (['s', 'si', 'sí'].includes(answer)) return true;
    if (['n', 'no'].includes(answer)) return false;
  }
}

/** Secrets go on a separate screen, so they do not stay in the scrollback. */
export async function showOnce(lines: string[], question: string) {
  process.stdout.write(`${ALTERNATE_SCREEN}${lines.join('\n')}\n\n`);
  try {
    while (!(await confirm(question)));
  } finally {
    process.stdout.write(MAIN_SCREEN);
  }
}

export function openBrowser(url: string) {
  say(`Si no se abre el navegador, entra en ${url}`);
  const [command, ...args] = openers[process.platform] ?? ['xdg-open'];
  spawn(command, [...args, url], { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}
