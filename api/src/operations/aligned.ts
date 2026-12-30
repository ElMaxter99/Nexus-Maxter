import { and, eq, inArray } from 'drizzle-orm';
import { versions } from '../db/schema';
import type { Services } from '../services';
import type { Operation } from './drivers/driver';

/** What reaches PRE with a version is a commit of its own without a tag, so it is called by that version. */
export async function withVersions<Row extends Operation>(
  { database }: Pick<Services, 'database'>,
  operations: Row[],
): Promise<Row[]> {
  const aligned = operations.filter(isAligned);
  const [first] = aligned;
  if (!first) return operations;
  const ids = aligned.flatMap(({ targetId }) => targetId ?? []);
  const found = await database
    .select({ id: versions.id, tag: versions.tag })
    .from(versions)
    .where(and(eq(versions.userId, first.userId), inArray(versions.id, ids)));
  return operations.map((operation) =>
    isAligned(operation)
      ? {
          ...operation,
          version: found.find(({ id }) => id === operation.targetId)?.tag ?? operation.version,
        }
      : operation,
  );
}

const isAligned = ({ environment, method }: Operation) => environment === 'pre' && method === 'tag';
