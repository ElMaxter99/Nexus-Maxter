import { and, asc, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { components, projects, ruleComponents, rules } from '../db/schema';
import { componentLabel } from '../domain/names';
import { ruleKinds } from '../domain/rules';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { moveWaitingRuns } from './closed-times';

const MAX_COMPONENTS = 50;

const scope = z.object({
  enabled: z.boolean(),
  componentIds: z
    .array(z.string().min(1).max(100))
    .min(1)
    .max(MAX_COMPONENTS)
    .transform((ids) => [...new Set(ids)])
    .nullable(),
});
const time = z.iso.time({ precision: -1 });
const always = { closesAt: null, opensAt: null };

export const ruleRequest = z.union([
  scope
    .extend({ kind: z.literal('noProInHours'), closesAt: time, opensAt: time })
    .refine(({ closesAt, opensAt }) => closesAt !== opensAt),
  scope
    .extend({ kind: z.enum(ruleKinds).exclude(['noProInHours']) })
    .transform((rule) => ({ ...rule, ...always })),
]);

type RuleRequest = z.infer<typeof ruleRequest>;

export async function rulesFor({ database }: Services, userId: string, componentId: string) {
  return database
    .selectDistinct({ kind: rules.kind, closesAt: rules.closesAt, opensAt: rules.opensAt })
    .from(rules)
    .leftJoin(
      ruleComponents,
      and(
        eq(ruleComponents.userId, rules.userId),
        eq(ruleComponents.ruleId, rules.id),
        eq(ruleComponents.componentId, componentId),
      ),
    )
    .where(
      and(
        eq(rules.userId, userId),
        eq(rules.enabled, true),
        or(eq(rules.everywhere, true), isNotNull(ruleComponents.componentId)),
      ),
    );
}

export async function listRules({ database }: Services, userId: string) {
  const [all, scoped] = await Promise.all([
    database
      .select()
      .from(rules)
      .where(eq(rules.userId, userId))
      .orderBy(asc(rules.createdAt), asc(rules.id)),
    database
      .select({
        ruleId: ruleComponents.ruleId,
        id: components.id,
        name: components.name,
        project: projects.name,
      })
      .from(ruleComponents)
      .innerJoin(
        components,
        and(
          eq(components.userId, ruleComponents.userId),
          eq(components.id, ruleComponents.componentId),
        ),
      )
      .innerJoin(
        projects,
        and(eq(projects.userId, components.userId), eq(projects.id, components.projectId)),
      )
      .where(eq(ruleComponents.userId, userId))
      .orderBy(asc(projects.name), asc(components.name)),
  ]);
  return all.map(({ id, kind, enabled, everywhere, closesAt, opensAt }) => ({
    id,
    kind,
    enabled,
    closesAt,
    opensAt,
    components: everywhere
      ? null
      : scoped
          .filter(({ ruleId }) => ruleId === id)
          .map(({ id, name, project }) => ({ id, name: componentLabel(project, name) })),
  }));
}

export async function createRule(services: Services, userId: string, request: RuleRequest) {
  await requireComponents(services, userId, request.componentIds);
  const id = crypto.randomUUID();
  await services.database.insert(rules).values({
    userId,
    id,
    kind: request.kind,
    enabled: request.enabled,
    closesAt: request.closesAt,
    opensAt: request.opensAt,
    everywhere: request.componentIds === null,
    createdAt: services.now(),
  });
  await addComponents(services, userId, id, request.componentIds);
  await moveWaitingRuns(services, userId);
  return { id };
}

export async function updateRule(
  services: Services,
  userId: string,
  id: string,
  { kind, enabled, closesAt, opensAt, componentIds }: RuleRequest,
) {
  await requireComponents(services, userId, componentIds);
  const { database } = services;
  const [updated] = await database
    .update(rules)
    .set({ kind, enabled, closesAt, opensAt, everywhere: componentIds === null })
    .where(and(eq(rules.userId, userId), eq(rules.id, id)))
    .returning();
  if (!updated) throw new Problem('notFound');
  await database
    .delete(ruleComponents)
    .where(and(eq(ruleComponents.userId, userId), eq(ruleComponents.ruleId, id)));
  await addComponents(services, userId, id, componentIds);
  await moveWaitingRuns(services, userId);
}

export async function deleteRule(services: Services, userId: string, id: string) {
  const [deleted] = await services.database
    .delete(rules)
    .where(and(eq(rules.userId, userId), eq(rules.id, id)))
    .returning();
  if (!deleted) throw new Problem('notFound');
  await moveWaitingRuns(services, userId);
  return deleted;
}

async function requireComponents(
  { database }: Services,
  userId: string,
  componentIds: string[] | null,
) {
  if (!componentIds) return;
  const found = await database
    .select({ id: components.id })
    .from(components)
    .where(and(eq(components.userId, userId), inArray(components.id, componentIds)));
  if (found.length !== componentIds.length) throw new Problem('notFound');
}

async function addComponents(
  { database }: Services,
  userId: string,
  ruleId: string,
  componentIds: string[] | null,
) {
  if (!componentIds) return;
  // D1 accepts 100 parameters per statement and each row takes three.
  for (let start = 0; start < componentIds.length; start += 30) {
    const values = componentIds
      .slice(start, start + 30)
      .map((componentId) => ({ userId, ruleId, componentId }));
    await database.insert(ruleComponents).values(values);
  }
}
