import { and, asc, desc, eq, isNotNull } from 'drizzle-orm';
import { components, deployments, type environmentNames, environments } from '../db/schema';
import type { Release } from '../domain/versions';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import type { Component, Environment } from './drivers/driver';

export type EnvironmentName = (typeof environmentNames)[number];

const MAX_RELEASES = 200;

export async function getComponent({ database }: Services, userId: string, id: string) {
  const [[component], found] = await Promise.all([
    database
      .select()
      .from(components)
      .where(and(eq(components.userId, userId), eq(components.id, id))),
    database
      .select()
      .from(environments)
      .where(and(eq(environments.userId, userId), eq(environments.componentId, id)))
      .orderBy(asc(environments.name)),
  ]);
  if (!component) throw new Problem('notFound');
  return { component, environments: found };
}

export async function getEnvironment(
  services: Services,
  userId: string,
  componentId: string,
  name: EnvironmentName,
): Promise<{ component: Component; environment: Environment; environments: Environment[] }> {
  const found = await getComponent(services, userId, componentId);
  const environment = found.environments.find((candidate) => candidate.name === name);
  if (!environment) throw new Problem('notFound');
  return { ...found, environment };
}

export async function listReleases(
  { database }: Services,
  { userId, componentId, name }: Environment,
): Promise<Release[]> {
  const rows = await database
    .select()
    .from(deployments)
    .where(
      and(
        eq(deployments.userId, userId),
        eq(deployments.componentId, componentId),
        eq(deployments.environment, name),
        eq(deployments.status, 'succeeded'),
        isNotNull(deployments.commit),
        isNotNull(deployments.number),
      ),
    )
    .orderBy(desc(deployments.number))
    .limit(MAX_RELEASES);
  return rows.flatMap(({ commit, number, ...release }) =>
    commit && number ? [{ ...release, commit, number }] : [],
  );
}
