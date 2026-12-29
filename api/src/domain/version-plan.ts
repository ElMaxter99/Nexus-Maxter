import semver from 'semver';
import type { ChecksState } from '../operations/github';
import { type PullRequestTitles, releaseNotes, type SourceCommit } from './release-notes';

export const levels = ['patch', 'minor', 'major'] as const;
export type Level = (typeof levels)[number];

export type VersionCheck = {
  name: 'package' | 'native' | 'tag' | 'ci' | 'tagWorkflow' | 'noTagWorkflow' | 'changelog';
  status: ChecksState;
  blocking: boolean;
  /** The stores whose project has a number of its own. */
  platforms?: ('android' | 'ios')[];
};

/** One branch into another. It keeps the commit that was rehearsed, which is the one that goes out. */
export type Merge = {
  from: string;
  into: string;
  status: 'waiting' | 'current' | 'merged' | 'conflict';
  changes: number;
  commit: string | null;
  tree: string | null;
  files: string[];
};

export type Refusal = { reason: 'moved' | 'taken' | 'protected'; branch?: string };

export type Numbers = {
  latest: string | null;
  /** The number that package.json already has, when it is newer than the last tag. */
  prepared: string | null;
  choices: Record<Level, string>;
};

export function planNumbers(tags: string[], written: string | null): Numbers {
  const [latest = null] = tags
    .filter((tag) => semver.valid(tag) && !semver.prerelease(tag))
    .sort(semver.rcompare);
  const current = semver.valid(written);
  const prepared = current && (!latest || semver.gt(current, latest)) ? current : null;
  const base = semver.valid(latest) ?? current ?? '0.0.0';
  const next = (level: Level) => semver.inc(base, level) ?? base;
  return {
    latest,
    prepared,
    choices: { patch: next('patch'), minor: next('minor'), major: next('major') },
  };
}

const BREAKING = /^[a-z]+(?:\([^)]*\))?!:|^BREAKING[ -]CHANGE:/im;

/** What the changes ask for, by the way their commits are written. */
export function recommendLevel(commits: SourceCommit[], titles?: PullRequestTitles): Level {
  const written = [...commits.map(({ message }) => message), ...(titles?.values() ?? [])];
  if (written.some((text) => BREAKING.test(text))) return 'major';
  return releaseNotes(commits, false, titles).features.length > 0 ? 'minor' : 'patch';
}

export function isMajor(version: string, latest: string | null) {
  const from = semver.valid(latest);
  return from !== null && semver.major(version) > semver.major(from);
}

export const tagOf = (version: string, latest: string | null) =>
  latest && /^\d/.test(latest) ? version : `v${version}`;

export function planMerges(source: string, target: string, align: string[]): Merge[] {
  const pairs = [
    ...(source === target ? [] : [[source, target] as const]),
    ...align.filter((branch) => branch !== target).map((branch) => [target, branch] as const),
  ];
  return pairs.map(([from, into]) => ({
    from,
    into,
    status: 'waiting',
    changes: 0,
    commit: null,
    tree: null,
    files: [],
  }));
}

type Rehearsal = {
  source: string;
  commit: string;
  heads: Record<string, string>;
  merges: Merge[];
};

/** Where a branch would be after what has been rehearsed. */
export function tipOf({ source, commit, heads, merges }: Rehearsal, branch: string): string {
  const merged = merges.findLast(({ into, commit: found }) => into === branch && found);
  return merged?.commit ?? (branch === source ? commit : (heads[branch] ?? ''));
}
