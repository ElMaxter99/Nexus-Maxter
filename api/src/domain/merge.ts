/** What git calls the content of every file, by its path. */
export type Files = Map<string, string>;
export type Renames = Map<string, string>;
export type Side = { files: Files; renames: Renames };

/** The three contents that have to be read to know whether both changes fit. */
export type Clash = { path: string; base: string; ours: string; theirs: string };
export type MergePlan = { conflicts: string[]; clashes: Clash[] };

/**
 * With two starting points, git merges them first and starts from the result. Where both changed
 * the same file, its content is the one that joinContents names.
 */
export function joinFiles(before: Files, one: Files, other: Files): Files {
  const joined: Files = new Map();
  for (const path of new Set([...one.keys(), ...other.keys()])) {
    const [from, left, right] = [before.get(path), one.get(path), other.get(path)];
    if (left === right || right === from) {
      if (left) joined.set(path, left);
    } else if (left === from) {
      if (right) joined.set(path, right);
    } else if (left && right) joined.set(path, joinContents(from ?? '', left, right));
    else joined.set(path, left ?? right ?? '');
  }
  return joined;
}

/** Names a content that nobody has written yet: the one that results from merging these three. */
const joinContents = (...contents: [string, string, string]) => contents.join(' ');
export const partsOf = (content: string) => content.split(' ');

/** What git does before looking at the lines: only what both sides changed can collide. */
export function planMerge(base: Files, ours: Side, theirs: Side): MergePlan {
  const conflicts: string[] = [];
  const clashes: Clash[] = [];
  const renamed = new Set([...ours.renames.values(), ...theirs.renames.values()]);
  const paths = new Set([...base.keys(), ...ours.files.keys(), ...theirs.files.keys()]);
  for (const path of paths) {
    const before = base.get(path);
    const [one, other] = [locate(ours, path), locate(theirs, path)];
    const [left, right] = [ours.files.get(one), theirs.files.get(other)];
    if (before === undefined) {
      if (left && right && left !== right && !renamed.has(path)) conflicts.push(path);
      continue;
    }
    if (one !== path && other !== path && one !== other) conflicts.push(path);
    else if (left === right || left === before || right === before) continue;
    else if (left && right) clashes.push({ path: one, base: before, ours: left, theirs: right });
    else conflicts.push(path);
  }
  return { conflicts, clashes };
}

const locate = ({ files, renames }: Side, path: string) =>
  files.has(path) ? path : (renames.get(path) ?? path);

export type Merged = { text: string; isClean: boolean };

/** Both versions of a text joined the way git does, with marks where they collide. */
export function mergeTexts(base: string, ours: string, theirs: string): Merged {
  if (ours === theirs || base === theirs) return { text: ours, isClean: true };
  if (base === ours) return { text: theirs, isClean: true };
  const lines = splitLines(base);
  const mine = changesIn(lines, splitLines(ours));
  const others = changesIn(lines, splitLines(theirs));
  const written: string[] = [];
  let isClean = true;
  let [at, i, j] = [0, 0, 0];
  while (i < mine.length || j < others.length) {
    const [fromMine, fromOthers] = [i, j];
    const start = Math.min(mine[i]?.start ?? Infinity, others[j]?.start ?? Infinity);
    let end = start;
    for (let grows = true; grows; ) {
      grows = false;
      for (let next = mine[i]; next && next.start <= end; next = mine[++i]) {
        end = Math.max(end, next.end);
        grows = true;
      }
      for (let next = others[j]; next && next.start <= end; next = others[++j]) {
        end = Math.max(end, next.end);
        grows = true;
      }
    }
    const left = apply(lines, mine.slice(fromMine, i), start, end);
    const right = apply(lines, others.slice(fromOthers, j), start, end);
    written.push(...lines.slice(at, start));
    if (i === fromMine) written.push(...right);
    else if (j === fromOthers || left.join('') === right.join('')) written.push(...left);
    else {
      isClean = false;
      written.push('<<<<<<<\n', ...left, '=======\n', ...right, '>>>>>>>\n');
    }
    at = end;
  }
  written.push(...lines.slice(at));
  return { text: written.join(''), isClean };
}

const splitLines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** The lines of the original from start to end, and what is there instead. */
type Change = { start: number; end: number; lines: string[] };

function apply(base: string[], changes: Change[], start: number, end: number) {
  const written: string[] = [];
  let at = start;
  for (const change of changes) {
    written.push(...base.slice(at, change.start), ...change.lines);
    at = change.end;
  }
  return [...written, ...base.slice(at, end)];
}

/** Beyond this many different lines, what is left counts as one single change. */
const MAX_DISTANCE = 2_000;

/** The shortest list of changes between two texts, found as Myers described. */
function changesIn(base: string[], text: string[]): Change[] {
  let head = 0;
  while (head < base.length && head < text.length && base[head] === text[head]) head++;
  let tail = 0;
  while (
    tail < base.length - head &&
    tail < text.length - head &&
    base[base.length - 1 - tail] === text[text.length - 1 - tail]
  ) {
    tail++;
  }
  const [width, height] = [base.length - head - tail, text.length - head - tail];
  if (width === 0 && height === 0) return [];
  const whole = [{ start: head, end: head + width, lines: text.slice(head, head + height) }];
  if (width === 0 || height === 0) return whole;

  const limit = Math.min(width + height, MAX_DISTANCE);
  const zero = limit + 1;
  const reach = new Int32Array(2 * limit + 3);
  const trace: Int32Array[] = [];
  const at = (from: Int32Array, center: number, diagonal: number) => from[center + diagonal] ?? 0;
  const inserts = (from: Int32Array, center: number, depth: number, diagonal: number) =>
    diagonal === -depth ||
    (diagonal !== depth && at(from, center, diagonal - 1) < at(from, center, diagonal + 1));
  for (let depth = 0; depth <= limit; depth++) {
    trace.push(reach.slice(zero - depth - 1, zero + depth + 2));
    for (let diagonal = -depth; diagonal <= depth; diagonal += 2) {
      let x = inserts(reach, zero, depth, diagonal)
        ? at(reach, zero, diagonal + 1)
        : at(reach, zero, diagonal - 1) + 1;
      if (depth === 0) x = 0;
      while (x < width && x - diagonal < height && base[head + x] === text[head + x - diagonal])
        x++;
      reach[zero + diagonal] = x;
      if (x >= width && x - diagonal >= height) return backtrack();
    }
  }
  return whole;

  function backtrack() {
    const changes: Change[] = [];
    let [x, y] = [width, height];
    for (let depth = trace.length - 1; depth > 0; depth--) {
      const from = trace[depth] ?? new Int32Array();
      const center = depth + 1;
      const isInsert = inserts(from, center, depth, x - y);
      const before = isInsert ? x - y + 1 : x - y - 1;
      const startX = at(from, center, before);
      const startY = startX - before;
      const change = {
        start: head + startX,
        end: head + startX + (isInsert ? 0 : 1),
        lines: isInsert ? [text[head + startY] ?? ''] : [],
      };
      const next = changes[0];
      if (next?.start === change.end) {
        changes[0] = { ...change, end: next.end, lines: [...change.lines, ...next.lines] };
      } else changes.unshift(change);
      [x, y] = [startX, startY];
    }
    return changes;
  }
}
