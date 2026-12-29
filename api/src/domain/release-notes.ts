export type SourceCommit = { sha: string; message: string; parents: string[] };
export type Note = {
  title: string;
  /** As it was written, when that is not how it is shown. */
  subject?: string;
  pullRequest: number | null;
  commit: string;
};
export type PullRequestTitles = ReadonlyMap<number, string>;
export type ReleaseNotes = {
  features: Note[];
  fixes: Note[];
  others: Note[];
  truncated: boolean;
};

const MERGED_PULL_REQUEST = /^Merge pull request #(\d+) from \S+/;
const PLAIN_MERGE = /^Merge (remote-tracking )?(branch|commit|tag)/;
const SQUASHED = /\s*\(#(\d+)\)$/;
export const CONVENTIONAL = /^([a-z]+)(?:\([^)]*\))?!?:\s*/i;
const REPAIRS = /^(arregl|corr[ei]g|fix)/i;
/** What Nexus writes by itself when it creates a version. */
const VERSION_COMMIT =
  /^(Alineado \S+ con la versión |Upgrade to v?\d|chore: Update to v?\d|Versión \d+\.\d+\.\d+$)/;

const linesOf = ({ message }: SourceCommit) => message.split('\n').map((line) => line.trim());

/** The pull requests that were merged without writing down their title. */
export const untitledPullRequests = (commits: SourceCommit[]) => [
  ...new Set(
    commits.flatMap((commit) => {
      const [subject = '', ...body] = linesOf(commit);
      const pullRequest = MERGED_PULL_REQUEST.exec(subject)?.[1];
      return pullRequest && !body.some(Boolean) ? [Number(pullRequest)] : [];
    }),
  ),
];

export function releaseNotes(
  commits: SourceCommit[],
  truncated = false,
  titles: PullRequestTitles = new Map(),
): ReleaseNotes {
  const notes: ReleaseNotes = { features: [], fixes: [], others: [], truncated };
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  const visited = new Set<string>();
  const pending = commits.at(-1) ? [commits.at(-1)?.sha ?? ''] : [];

  while (pending.length > 0) {
    const commit = bySha.get(pending.pop() ?? '');
    if (!commit || visited.has(commit.sha)) continue;
    visited.add(commit.sha);
    const [mainline, ...merged] = commit.parents;
    const [subject = '', ...body] = linesOf(commit);
    const isOwn = VERSION_COMMIT.test(subject);
    const pullRequest = MERGED_PULL_REQUEST.exec(subject)?.[1];
    if (pullRequest) {
      const title = body.find(Boolean) ?? titles.get(Number(pullRequest)) ?? subject;
      addNote(notes, title, Number(pullRequest), commit.sha);
    } else if (merged.length > 0 && (isOwn || PLAIN_MERGE.test(subject))) {
      pending.push(...merged.reverse());
    } else if (subject && !isOwn) {
      const squashed = SQUASHED.exec(subject)?.[1];
      addNote(notes, subject.replace(SQUASHED, ''), squashed ? Number(squashed) : null, commit.sha);
    }
    if (mainline) pending.unshift(mainline);
  }
  return notes;
}

function addNote(notes: ReleaseNotes, subject: string, pullRequest: number | null, commit: string) {
  const type = CONVENTIONAL.exec(subject)?.[1]?.toLowerCase();
  const text = subject.replace(CONVENTIONAL, '');
  const title = text.charAt(0).toUpperCase() + text.slice(1);
  const note = { title, ...(title !== subject && { subject }), pullRequest, commit };
  if (type === 'fix' || (!type && REPAIRS.test(title))) notes.fixes.push(note);
  else if (type === 'feat' || (!type && pullRequest)) notes.features.push(note);
  else notes.others.push(note);
}

/** The title of the change that somebody looks for, if any. */
export function findNote(notes: ReleaseNotes | null, search: string): string | null {
  const all = notes ? [...notes.features, ...notes.fixes, ...notes.others] : [];
  return all.find(({ title }) => includes(title, search))?.title ?? null;
}

export const includes = (text: string, search: string) => fold(text).includes(fold(search));

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export function describeNotes(notes: ReleaseNotes | null) {
  const section = (title: string, found: Note[]) =>
    found.length > 0
      ? [
          `## ${title}\n\n${found
            .map(({ title, pullRequest }) => `- ${title}${pullRequest ? ` (#${pullRequest})` : ''}`)
            .join('\n')}`,
        ]
      : [];
  return notes
    ? [...section('Funciones', notes.features), ...section('Arreglos', notes.fixes)].join('\n\n')
    : '';
}

/** Reads back what `describeNotes` wrote, or nothing when somebody else wrote it. */
export function readNotes(text: string): ReleaseNotes | null {
  const notes: ReleaseNotes = { features: [], fixes: [], others: [], truncated: false };
  let section: Note[] | undefined;
  for (const line of text.split('\n').map((line) => line.trim())) {
    if (line.startsWith('## ')) {
      section = { Funciones: notes.features, Arreglos: notes.fixes }[line.slice(3)];
    } else if (section && line.startsWith('- ')) {
      const pullRequest = SQUASHED.exec(line)?.[1];
      section.push({
        title: line.slice(2).replace(SQUASHED, ''),
        pullRequest: pullRequest ? Number(pullRequest) : null,
        commit: '',
      });
    }
  }
  return notes.features.length + notes.fixes.length > 0 ? notes : null;
}
