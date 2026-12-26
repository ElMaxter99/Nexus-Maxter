import { and, asc, eq } from 'drizzle-orm';
import { operations } from '../db/schema';
import type { Services } from '../services';
import type { Environment } from './drivers/driver';

/** The commits that someone went back from, until they deploy them again. */
export async function retiredCommits(
  { database }: Services,
  { userId, componentId, name }: Pick<Environment, 'userId' | 'componentId' | 'name'>,
): Promise<Set<string>> {
  const finished = await database
    .select({
      kind: operations.kind,
      commit: operations.commit,
      replaced: operations.replacedCommit,
    })
    .from(operations)
    .where(
      and(
        eq(operations.userId, userId),
        eq(operations.componentId, componentId),
        eq(operations.environment, name),
        eq(operations.status, 'succeeded'),
      ),
    )
    .orderBy(asc(operations.createdAt));
  const retired = new Set<string>();
  for (const { kind, commit, replaced } of finished) {
    if (kind === 'rollback' && replaced) retired.add(replaced);
    retired.delete(commit);
  }
  return retired;
}
