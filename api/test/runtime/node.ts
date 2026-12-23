import type { Database } from '../../src/db/database';
import { openDatabase } from '../../src/runtime/node-database';

export async function createTestDatabase(): Promise<Database> {
  return openDatabase(':memory:');
}
