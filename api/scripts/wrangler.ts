import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export type Execute = (statement: string) => Record<string, unknown>[];

const apiDirectory = join(import.meta.dirname, '..');
const wranglerPath = join(
  dirname(createRequire(import.meta.url).resolve('wrangler/package.json')),
  'bin/wrangler.js',
);

export function runWrangler(
  args: string[],
  { input, interactive = false }: { input?: string; interactive?: boolean } = {},
): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [wranglerPath, ...args], {
    cwd: apiDirectory,
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    ...(interactive ? { stdio: 'inherit' as const } : { input: input ?? '' }),
  });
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
