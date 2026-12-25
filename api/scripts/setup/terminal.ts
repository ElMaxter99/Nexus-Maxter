import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { styleText } from 'node:util';

const ALTERNATE_SCREEN = '\x1b[?1049h\x1b[H';
const MAIN_SCREEN = '\x1b[?1049l';
const CLEAR_LINE = '\r\x1b[2K';
const LABEL_WIDTH = 22;
const openers: Partial<Record<NodeJS.Platform, [string, ...string[]]>> = {
  darwin: ['open'],
  win32: ['rundll32', 'url.dll,FileProtocolHandler'],
};

/** A problem the person can solve: it is shown without a stack trace. */
export class SetupError extends Error {}

type Style = Parameters<typeof styleText>[0];
const styled = (style: Style) => (text: string) =>
  styleText(style, text, { stream: process.stdout });
export const bold = styled('bold');
export const dim = styled('dim');
export const link = styled('cyan');
const green = styled('green');
const yellow = styled('yellow');
const red = styled('red');

let showsProgress = false;
let insideStep = false;
let endsBlank = false;
let totalSteps = 0;

export function numberSteps(total: number) {
  totalSteps = total;
}

function clearProgress() {
  if (showsProgress) process.stdout.write(CLEAR_LINE);
  showsProgress = false;
}

export function say(text = '') {
  clearProgress();
  console.log(text.replace(/^(?=.)/gm, '  '));
  endsBlank = text === '' || text.endsWith('\n');
}

export const warn = (text: string) => say(`${yellow('!')} ${text}`);

export function fail(text: string) {
  clearProgress();
  console.error(`\n  ${red('✗')} ${text}`);
}

export function step(number: number, title: string, ...lines: string[]) {
  const position = totalSteps ? `${dim(`${number}/${totalSteps}`)}  ` : '';
  say(`\n${position}${bold(title)}\n`);
  for (const line of lines) say(line);
  if (lines.length > 0) say();
  insideStep = true;
}

function status(mark: string, label: string, detail: string) {
  if (insideStep && !endsBlank) say();
  insideStep = false;
  say(detail ? `${mark} ${label.padEnd(LABEL_WIDTH)} ${dim(detail)}` : `${mark} ${label}`);
}

export const done = (label: string, detail = '') => status(green('✓'), label, detail);
export const pending = (label: string, detail = '') => status(dim('○'), label, detail);

/** Belongs to the step in progress, so it does not close it. */
export const note = (text: string) => say(`${green('✓')} ${text}`);

/** A line that the next one replaces. */
export function progress(text: string) {
  if (!process.stdout.isTTY) return;
  process.stdout.write(`${CLEAR_LINE}  ${yellow('◌')} ${text}`);
  showsProgress = true;
}

export async function ask(
  question: string,
  { hidden = false, suggestion = '' } = {},
): Promise<string> {
  clearProgress();
  const silent = new Writable({ write: (_chunk, _encoding, callback) => callback() });
  const terminal = createInterface({
    input: process.stdin,
    output: hidden ? silent : process.stdout,
    terminal: true,
  });
  const prompt = `  ${link('›')} ${question}${suggestion && dim(` [${suggestion}]`)}: `;
  terminal.on('SIGINT', leave).on('close', leave);
  if (hidden) process.stdout.write(prompt);
  const answer = await terminal.question(hidden ? '' : prompt);
  terminal.off('close', leave).close();
  endsBlank = false;
  if (hidden) process.stdout.write('\n');
  return answer.trim() || suggestion;
}

/** Ctrl+C and Ctrl+D. */
function leave() {
  process.stdout.write(`${MAIN_SCREEN}\n`);
  process.exit(130);
}

export async function confirm(question: string): Promise<boolean> {
  for (;;) {
    const answer = (await ask(`${question} ${dim('(s/n)')}`)).toLowerCase();
    if (['s', 'si', 'sí'].includes(answer)) return true;
    if (['n', 'no'].includes(answer)) return false;
    warn('Responde s o n.');
  }
}

/** Secrets go on a separate screen, so they do not stay in the scrollback. */
export async function showOnce(title: string, lines: string[], question: string) {
  process.stdout.write(ALTERNATE_SCREEN);
  try {
    say(`\n${bold(title)}\n`);
    say(`${lines.join('\n')}\n`);
    while (!(await confirm(question)));
  } finally {
    process.stdout.write(MAIN_SCREEN);
  }
}

export function openBrowser(url: string) {
  say(dim('Si no se abre el navegador, entra aquí:'));
  say(`${link(url)}\n`);
  const [command, ...args] = openers[process.platform] ?? ['xdg-open'];
  spawn(command, [...args, url], { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}
