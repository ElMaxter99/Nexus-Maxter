import { and, asc, eq, lte } from 'drizzle-orm';
import { nexusSteps } from '../db/schema';
import type { Services } from '../services';
import { requireAccess } from './access';
import { tellAboutNexus } from './alerts';
import { failedPhase, listDeployments, readDeployment } from './runs';
import { replacedBy } from './status';

const MINUTE = 60_000;
const LOOK_EVERY_MINUTES = 2;
const LONGEST_MINUTES = 120;

export const nextLook = ({ now }: Services) =>
  new Date(now().getTime() + LOOK_EVERY_MINUTES * MINUTE);

/** Somebody deployed it and may have left, so how it went is told anyway. */
export async function followOldestLaunch(services: Services): Promise<boolean> {
  const { database, now } = services;
  const [due] = await database
    .select()
    .from(nexusSteps)
    .where(lte(nexusSteps.followAt, now()))
    .orderBy(asc(nexusSteps.followAt))
    .limit(1);
  if (!due?.followAt || !due.deploymentId) return false;
  const isLate = now().getTime() - due.createdAt.getTime() > LONGEST_MINUTES * MINUTE;
  const [claimed] = await database
    .update(nexusSteps)
    .set({ followAt: isLate ? null : nextLook(services) })
    .where(and(eq(nexusSteps.id, due.id), eq(nexusSteps.followAt, due.followAt)))
    .returning();
  if (!claimed) return false;

  const id = due.deploymentId;
  const access = await requireAccess(services, { actions: 'read' });
  const { status, phases, finishedAt } = await readDeployment(access, id);
  if (status === 'running') return true;
  const base = {
    version: due.version ?? '',
    at: finishedAt ?? now().toISOString(),
  };
  if (status === 'succeeded') {
    const previousVersion = replacedBy(id, await listDeployments(access)) ?? null;
    await tellAboutNexus(services, `${id}:deployed`, {
      ...base,
      kind: 'success',
      automatic: true,
      previousVersion,
      path: '/nexus',
    });
  } else {
    await tellAboutNexus(services, `${id}:failed`, {
      ...base,
      kind: 'failure',
      stage: failedPhase(phases),
      activeVersion: services.release.version,
      log: [],
      path: `/nexus/deployments/${id}`,
    });
  }
  await database.update(nexusSteps).set({ followAt: null }).where(eq(nexusSteps.id, due.id));
  return true;
}
