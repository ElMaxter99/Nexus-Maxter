import { and, asc, eq } from 'drizzle-orm';
import type { Place } from '../configuration/configuration';
import { components, environments, linkedServers, projects } from '../db/schema';
import type { Services } from '../services';

const ofPlace = ({ userId, componentId, environment }: Place) =>
  and(
    eq(linkedServers.userId, userId),
    eq(linkedServers.componentId, componentId),
    eq(linkedServers.environment, environment),
  );

/** The server that said it uses this configuration, while the repository still encrypts for it. */
export async function findServer(
  { database }: Services,
  place: Place,
  recipient: string | undefined,
) {
  const [found] = await database.select().from(linkedServers).where(ofPlace(place));
  if (!found || found.recipient !== recipient) return null;
  const { name, passkey, version, appliedAt } = found;
  return { name, passkey, version, appliedAt };
}

type Server = { name: string; recipient: string; passkey: string };

export async function rememberServer({ database }: Services, place: Place, server: Server) {
  const [known] = await database.select().from(linkedServers).where(ofPlace(place));
  const isNew = known?.recipient !== server.recipient;
  const changes = { ...server, ...(isNew && { version: null, appliedAt: null }) };
  const { userId, componentId, environment } = linkedServers;
  await database
    .insert(linkedServers)
    .values({ ...place, ...changes })
    .onConflictDoUpdate({ target: [userId, componentId, environment], set: changes });
}

export async function rememberVersion({ database, now }: Services, place: Place, version: number) {
  await database.update(linkedServers).set({ version, appliedAt: now() }).where(ofPlace(place));
}

/** Every environment that a server could use, with the one that already does. */
export function listPlaces({ database }: Services, userId: string) {
  return database
    .select({
      componentId: components.id,
      component: components.name,
      project: projects.name,
      environment: environments.name,
      server: linkedServers.name,
    })
    .from(environments)
    .innerJoin(
      components,
      and(eq(components.userId, environments.userId), eq(components.id, environments.componentId)),
    )
    .innerJoin(
      projects,
      and(eq(projects.userId, components.userId), eq(projects.id, components.projectId)),
    )
    .leftJoin(
      linkedServers,
      and(
        eq(linkedServers.userId, environments.userId),
        eq(linkedServers.componentId, environments.componentId),
        eq(linkedServers.environment, environments.name),
      ),
    )
    .where(and(eq(environments.userId, userId), eq(components.target, 'server')))
    .orderBy(asc(projects.name), asc(components.name), asc(environments.name));
}
