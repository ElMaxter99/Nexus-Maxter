import { nexusSteps } from '../db/schema';
import type { Services } from '../services';

export type Author = { id: string; username: string };

type NexusStep = Pick<
  typeof nexusSteps.$inferInsert,
  'kind' | 'version' | 'deploymentId' | 'runId' | 'followAt'
>;

/** It has already happened in GitHub, so a problem here only reaches the log. */
export async function recordNexusStep(
  { database, now }: Services,
  { id: userId, username }: Author,
  step: NexusStep,
) {
  await Promise.resolve(
    database
      .insert(nexusSteps)
      .values({ id: crypto.randomUUID(), userId, username, createdAt: now(), ...step }),
  ).catch((error) => console.error('Nexus step not recorded', error));
}
