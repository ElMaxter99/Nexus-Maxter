import { describe, expect, it } from 'vitest';
import { joinFiles, mergeTexts, planMerge } from '../src/domain/merge';

const lines = (text: string) => `${text.split(' ').join('\n')}\n`;
const side = (files: Record<string, string>, renames: Record<string, string> = {}) => ({
  files: new Map(Object.entries(files)),
  renames: new Map(Object.entries(renames)),
});
const plan = (
  base: Record<string, string>,
  ours: ReturnType<typeof side>,
  theirs: ReturnType<typeof side>,
) => planMerge(new Map(Object.entries(base)), ours, theirs);

describe('merging texts', () => {
  const base = lines('a b c d e');

  it('joins what each side changed in a different place', () => {
    expect(mergeTexts(base, lines('A b c d e'), lines('a b c d E'))).toEqual({
      text: lines('A b c d E'),
      isClean: true,
    });
    expect(mergeTexts(base, lines('x a b c d e'), lines('a b c d'))).toEqual({
      text: lines('x a b c d'),
      isClean: true,
    });
  });

  it('accepts the same change on both sides', () => {
    expect(mergeTexts(base, lines('a X c d e'), lines('a X c d e')).isClean).toBe(true);
    expect(mergeTexts(base, lines('a X c d e'), lines('a X c d E')).isClean).toBe(true);
  });

  it('stops where both sides wrote something else, even in the next line', () => {
    expect(mergeTexts(base, lines('a X c d e'), lines('a Y c d e')).isClean).toBe(false);
    expect(mergeTexts(base, lines('a X c d e'), lines('a b Y d e')).isClean).toBe(false);
    expect(mergeTexts('', lines('one'), lines('two')).isClean).toBe(false);
  });

  it('stops when both add something at the same end, whichever lines are repeated', () => {
    const block = lines('one { x }');
    const ours = `${block}${lines('two { x }')}`;
    const theirs = `${block}${lines('three { y }')}`;
    expect(mergeTexts(block, ours, theirs).isClean).toBe(false);
    expect(mergeTexts(block, theirs, ours).isClean).toBe(false);
  });

  it('tells a missing last line break from the rest', () => {
    expect(mergeTexts('a\nb', 'a\nb\n', 'a\nc').isClean).toBe(false);
  });
});

describe('merging files', () => {
  it('only looks inside what both sides changed', () => {
    expect(
      plan(
        { mine: '1', theirs: '1', both: '1', same: '1' },
        side({ mine: '2', theirs: '1', both: '2', same: '2', new: '1' }),
        side({ mine: '1', theirs: '2', both: '3', same: '2', other: '1' }),
      ),
    ).toEqual({ conflicts: [], clashes: [{ path: 'both', base: '1', ours: '2', theirs: '3' }] });
  });

  it('needs somebody to decide about what one side deletes and the other changes', () => {
    expect(plan({ a: '1', b: '1' }, side({ b: '2' }), side({ a: '2' })).conflicts).toEqual([
      'a',
      'b',
    ]);
    expect(plan({ a: '1' }, side({}), side({ a: '1' })).conflicts).toEqual([]);
    expect(plan({}, side({ a: '1' }), side({ a: '2' })).conflicts).toEqual(['a']);
  });

  it('follows a renamed file', () => {
    expect(plan({ old: '1' }, side({ new: '2' }, { old: 'new' }), side({ old: '3' }))).toEqual({
      conflicts: [],
      clashes: [{ path: 'new', base: '1', ours: '2', theirs: '3' }],
    });
    expect(
      plan({ old: '1' }, side({ one: '1' }, { old: 'one' }), side({ two: '1' }, { old: 'two' }))
        .conflicts,
    ).toEqual(['old']);
  });

  it('starts from both commits when the branches were already merged into each other', () => {
    const files = (content: Record<string, string>) => new Map(Object.entries(content));
    expect(
      joinFiles(
        files({ a: '1', b: '1', c: '1', gone: '1' }),
        files({ a: '2', b: '1', c: '2', gone: '1' }),
        files({ a: '1', b: '2', c: '3', new: '1' }),
      ),
    ).toEqual(files({ a: '2', b: '2', c: '1 2 3', new: '1' }));
  });
});
