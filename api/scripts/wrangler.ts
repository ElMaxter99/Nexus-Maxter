import { type SpawnSyncReturns, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export type Execute = (statement: string) => Record<string, unknown>[];

const apiDirectory = join(import.meta.dirname, '..');
const wranglerPath = join(
  dirname(createRequire(import.meta.url).resolve('wrangler/package.json')),
  'bin/wrangler.js',
);

const wranglerOptions = () => ({
  cwd: apiDirectory,
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
});

export function runWrangler(
  args: string[],
  { input = '' }: { input?: string } = {},
): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [wranglerPath, ...args], {
    ...wranglerOptions(),
    encoding: 'utf8',
    input,
  });
}

/** Gives every piece of output while the command is still running. */
export async function followWrangler(args: string[], onOutput: (text: string) => void) {
  const child = spawn(process.execPath, [wranglerPath, ...args], {
    ...wranglerOptions(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', onOutput);
  }
  const [status] = await once(child, 'close');
  return status as number | null;
}

export function wrangler(args: string[], input?: string): string {
  const { status, stdout, stderr } = runWrangler(args, input === undefined ? {} : { input });
  if (status !== 0) {
    throw new Error(`wrangler ${args.slice(0, 2).join(' ')}\n${stderr || stdout}`);
  }
  return stdout;
}

export function d1Executor(remote: boolean): Execute {
  return (statement) => {
    const location = remote ? '--remote' : '--local';
    const output = wrangler(['d1', 'execute', 'nexus', location, '--json', '--command', statement]);
    return JSON.parse(output)[0].results;
  };
}

export function quote(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}
