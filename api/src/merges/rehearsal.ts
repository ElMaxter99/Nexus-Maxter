import { type Files, joinFiles, mergeTexts, partsOf, planMerge } from '../domain/merge';
import { type Divergence, readDivergence, readFiles, readTexts } from '../providers/github-merges';

const MAX_STARTING_POINTS = 6;

export type MergeRehearsal = { conflicts: string[]; changedFiles: number };

/** Merges like git would, only by reading: nothing is written in the repository, not even apart. */
export async function rehearseMerge(
  token: string,
  repository: string,
  { base, head }: { base: string; head: string },
): Promise<MergeRehearsal> {
  const [incoming, present] = await Promise.all([
    readDivergence(token, repository, base, head),
    readDivergence(token, repository, head, base),
  ]);
  const { changedFiles, status } = incoming;
  if (status !== 'diverged') return { conflicts: [], changedFiles };
  const [before, ours, theirs] = await Promise.all([
    readStart(token, repository, incoming),
    readFiles(token, repository, base),
    readFiles(token, repository, head),
  ]);
  const { conflicts, clashes } = planMerge(
    before,
    { files: ours, renames: present.renames },
    { files: theirs, renames: incoming.renames },
  );
  const contents = clashes.flatMap((clash) => [clash.base, clash.ours, clash.theirs]);
  const texts = await readTexts(token, repository, [
    ...new Set(contents.flatMap(partsOf).filter(Boolean)),
  ]);
  const colliding = clashes.filter((clash) => {
    const [start, mine, other] = [clash.base, clash.ours, clash.theirs].map((content) =>
      textOf(content, texts),
    );
    if (start == null || mine == null || other == null) return true;
    return !mergeTexts(start, mine, other).isClean;
  });
  return {
    conflicts: [...new Set([...conflicts, ...colliding.map(({ path }) => path)])].sort(),
    changedFiles,
  };
}

function textOf(content: string, texts: Map<string, string | null>): string | null {
  const [before, one, other] = partsOf(content);
  if (one === undefined || other === undefined) return texts.get(content) ?? null;
  const [start, left, right] = [before ? texts.get(before) : '', texts.get(one), texts.get(other)];
  if (start == null || left == null || right == null) return null;
  return mergeTexts(start, left, right).text;
}

/** Two branches that have been merged into each other have more than one commit to start from. */
async function readStart(
  token: string,
  repository: string,
  { mergeBase, parents }: Divergence,
): Promise<Files> {
  const others = parents.filter((parent) => parent !== mergeBase).slice(-MAX_STARTING_POINTS);
  const apart = await Promise.all(
    others.map((other) => readDivergence(token, repository, mergeBase, other)),
  );
  const at = apart.findIndex(({ status }) => status === 'diverged');
  const [other, found] = [others[at], apart[at]];
  if (other && found) {
    const [before, one, two] = await Promise.all([
      readFiles(token, repository, found.mergeBase),
      readFiles(token, repository, mergeBase),
      readFiles(token, repository, other),
    ]);
    return joinFiles(before, one, two);
  }
  return readFiles(token, repository, mergeBase);
}
