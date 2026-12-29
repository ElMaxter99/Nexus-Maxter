import { and, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { nexusRules, nexusRuns } from '../db/schema';
import { allowedFrom, type DeploymentRules } from '../domain/calendar';
import type { Services } from '../services';

const ONLY = 1;
const initial: DeploymentRules = {
  avoidWeekends: false,
  avoidHours: false,
  closesAt: '20:00',
  opensAt: '08:00',
};
const time = z.iso.time({ precision: -1 });

export const nexusRulesRequest = z
  .object({ avoidWeekends: z.boolean(), avoidHours: z.boolean(), closesAt: time, opensAt: time })
  .refine(({ closesAt, opensAt }) => closesAt !== opensAt);

export async function getNexusRules({ database }: Services): Promise<DeploymentRules> {
  const [found] = await database.select().from(nexusRules).where(eq(nexusRules.id, ONLY));
  if (!found) return initial;
  const { id: _, ...rules } = found;
  return rules;
}

export async function saveNexusRules(services: Services, rules: DeploymentRules) {
  await services.database
    .insert(nexusRules)
    .values({ id: ONLY, ...rules })
    .onConflictDoUpdate({ target: nexusRules.id, set: rules });
  await moveWaitingRuns(services, rules);
}

/** When a run is deployed, and when it would have been without the rules. */
export function plannedFor(moment: Date, rules: DeploymentRules) {
  const { at, movedBy } = allowedFrom(moment, rules);
  return { deployAt: at, movedFrom: movedBy && moment, movedBy };
}

/** What still has to come follows the new rules. What was due stays where they left it. */
async function moveWaitingRuns({ database, now }: Services, rules: DeploymentRules) {
  const runs = await database
    .select()
    .from(nexusRuns)
    .where(
      and(
        isNotNull(nexusRuns.deployAt),
        or(
          inArray(nexusRuns.status, ['creating', 'waiting']),
          and(eq(nexusRuns.status, 'unchanged'), isNotNull(nexusRuns.attemptAt)),
        ),
      ),
    );
  for (const { id, status, deployAt, movedFrom, movedBy } of runs) {
    if (!deployAt || deployAt <= now()) continue;
    const wanted = movedFrom ?? deployAt;
    const isAhead = wanted > now();
    const planned = plannedFor(isAhead ? wanted : deployAt, rules);
    await database
      .update(nexusRuns)
      .set({
        ...planned,
        ...(!isAhead && { movedFrom: wanted, movedBy: planned.movedBy ?? movedBy }),
        ...(status !== 'creating' && { startedAt: planned.deployAt, attemptAt: planned.deployAt }),
      })
      .where(and(eq(nexusRuns.id, id), eq(nexusRuns.status, status)));
  }
}
