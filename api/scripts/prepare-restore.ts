import { readFileSync, writeFileSync } from 'node:fs';
import { prepareDump } from '../src/runtime/node-database';

const [source, target] = process.argv.slice(2);
if (!source || !target) {
  console.error('npm run restore:prepare -w api -- <export.sql> <restore.sql>');
  process.exit(1);
}
writeFileSync(target, prepareDump(readFileSync(source, 'utf8')), { mode: 0o600 });
