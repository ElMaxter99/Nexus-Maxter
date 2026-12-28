import { and, eq } from 'drizzle-orm';
import { releaseNotes } from '../db/schema';
import type { ReleaseNotes } from '../domain/release-notes';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { readToken } from './checks';
import type { Component } from './drivers/driver';
import { changesBetween } from './github';

const COMPARISONS_PER_REQUEST = 6;

/** What there is between two versions, by their commits or their tags. */
export type Range = { base: string; head: string };

const keyOf = ({ base, head }: Range) => `${base}...${head}`;

/** GitHub is only asked for a few each time, so it takes several requests to know them all. */
export async function collectNotes(services: Services, component: Component, ranges: Range[]) {
  const { database } = services;
  const rows = await database
    .select()
    .from(releaseNotes)
    .where(
      and(eq(releaseNotes.userId, component.userId), eq(releaseNotes.componentId, component.id)),
    );
  const notes = new Map<string, ReleaseNotes>(
    rows.map((row) => [keyOf({ base: row.baseCommit, head: row.headCommit }), row.notes]),
  );
  const missing = ranges.filter((range) => !notes.has(keyOf(range)));
  let failure: string | null = null;
  if (missing.length > 0) {
    try {
      const token = await readToken(services, component);
      await Promise.all(
        missing.slice(0, COMPARISONS_PER_REQUEST).map(async ({ base, head }) => {
          const found = await changesBetween(token, component.repository, base, head);
          notes.set(keyOf({ base, head }), found);
          await database
            .insert(releaseNotes)
            .values({
              userId: component.userId,
              componentId: component.id,
              baseCommit: base,
              headCommit: head,
              notes: found,
            })
            .onConflictDoNothing();
        }),
      );
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      failure = error.details.reason ?? error.code;
    }
  }
  return {
    failure,
    incomplete: !failure && missing.length > COMPARISONS_PER_REQUEST,
    notesOf: (range: Range | null) => (range && notes.get(keyOf(range))) ?? null,
  };
}
