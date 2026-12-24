import { and, desc, eq, gte, isNotNull, max } from 'drizzle-orm';
import { deployments, type environmentNames } from '../db/schema';
import type { Services } from '../services';

type Row = typeof deployments.$inferSelect;

export type EnvironmentKey = {
  userId: string;
  componentId: string;
  environment: (typeof environmentNames)[number];
};
export type DeploymentRecord = Omit<Row, keyof EnvironmentKey | 'number'>;

const ROWS_PER_INSERT = 7;

export async function recordDeployments(
  { database }: Services,
  key: EnvironmentKey,
  records: DeploymentRecord[],
) {
  if (records.length === 0) return;
  const ordered = records.toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const oldest = ordered[0]?.createdAt ?? new Date(0);
  const [known, [last]] = await Promise.all([
    database
      .select()
      .from(deployments)
      .where(and(inEnvironment(key), gte(deployments.createdAt, oldest))),
    database
      .select({ number: max(deployments.number) })
      .from(deployments)
      .where(inEnvironment(key)),
  ]);
  const byId = new Map(known.map((row) => [row.externalId, row]));
  let number = last?.number ?? 0;
  const added: Row[] = [];
  for (const record of ordered) {
    const current = byId.get(record.externalId);
    if (current && current.status === record.status) continue;
    const numbered = current?.number ?? (record.status === 'succeeded' ? ++number : null);
    if (!current) {
      added.push({ ...key, ...record, number: numbered });
      continue;
    }
    await database
      .update(deployments)
      .set({
        status: record.status,
        number: numbered,
        commit: current.commit ?? record.commit,
        version: current.version ?? record.version,
        url: current.url ?? record.url,
      })
      .where(and(inEnvironment(key), eq(deployments.externalId, record.externalId)));
  }
  for (let start = 0; start < added.length; start += ROWS_PER_INSERT) {
    await database
      .insert(deployments)
      .values(added.slice(start, start + ROWS_PER_INSERT))
      .onConflictDoNothing();
  }
}

export async function findDeployment(
  { database }: Services,
  key: EnvironmentKey,
  externalId?: string,
): Promise<Row | undefined> {
  const [row] = await database
    .select()
    .from(deployments)
    .where(
      and(
        inEnvironment(key),
        externalId ? eq(deployments.externalId, externalId) : isNotNull(deployments.number),
      ),
    )
    .orderBy(desc(deployments.createdAt))
    .limit(1);
  return row;
}

const inEnvironment = (key: EnvironmentKey) =>
  and(
    eq(deployments.userId, key.userId),
    eq(deployments.componentId, key.componentId),
    eq(deployments.environment, key.environment),
  );
