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
  const found = definition.safeParse(readYaml(content));
  if (!found.success) return false;
  const { push: trigger } = found.data.on as { push?: z.infer<typeof push> };
  if (trigger === undefined) return false;
  if (trigger === null) return true;
  const { tags, 'tags-ignore': ignored } = trigger;
  if (tags) {
    return tags.reduce(
      (starts, pattern) =>
        pattern.startsWith('!')
          ? starts && !matches(pattern.slice(1), tag)
          : starts || matches(pattern, tag),
      false,
    );
  }
  if (ignored) return !ignored.some((pattern) => matches(pattern, tag));
  return !trigger.branches && !trigger['branches-ignore'];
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
