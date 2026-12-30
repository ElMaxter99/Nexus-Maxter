import { parse } from 'yaml';
import { z } from 'zod';

const patterns = z.union([z.string().transform((one) => [one]), z.array(z.string())]).optional();
const push = z
  .object({
    tags: patterns,
    'tags-ignore': patterns,
    branches: patterns,
    'branches-ignore': patterns,
  })
  .nullable();
const definition = z.object({
  on: z.union([
    z.string().transform((event) => (event === 'push' ? { push: null } : {})),
    z.array(z.string()).transform((events) => (events.includes('push') ? { push: null } : {})),
    z.object({ push: push.optional() }),
  ]),
});

/** Whether GitHub starts this workflow when the tag is created. */
export function startsWithTag(content: string, tag: string): boolean {
  const trigger = pushIn(content);
  if (!trigger) return trigger === null;
  const chosen = isChosen(tag, trigger.tags, trigger['tags-ignore']);
  return chosen ?? !(trigger.branches || trigger['branches-ignore']);
}

/** Whether GitHub starts this workflow when the branch moves. */
export function startsWithBranch(content: string, branch: string): boolean {
  const trigger = pushIn(content);
  if (!trigger) return trigger === null;
  const chosen = isChosen(branch, trigger.branches, trigger['branches-ignore']);
  return chosen ?? !(trigger.tags || trigger['tags-ignore']);
}

/** Null when any push starts it, and undefined when none does. */
function pushIn(content: string) {
  const found = definition.safeParse(readYaml(content));
  return found.success ? (found.data.on as { push?: z.infer<typeof push> }).push : undefined;
}

function isChosen(name: string, chosen: string[] | undefined, ignored: string[] | undefined) {
  if (chosen) {
    return chosen.reduce(
      (starts, pattern) =>
        pattern.startsWith('!')
          ? starts && !matches(pattern.slice(1), name)
          : starts || matches(pattern, name),
      false,
    );
  }
  return ignored && !ignored.some((pattern) => matches(pattern, name));
}

function matches(pattern: string, tag: string) {
  const expression = pattern
    .replace(/[.^$(){}|\\]/g, '\\$&')
    .replace(/\*+/g, (stars) => (stars.length > 1 ? '.*' : '[^/]*'));
  try {
    return new RegExp(`^${expression}$`).test(tag);
  } catch {
    return false;
  }
}

function readYaml(content: string): unknown {
  try {
    return parse(content);
  } catch {
    return undefined;
  }
}
