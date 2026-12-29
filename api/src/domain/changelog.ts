import { CONVENTIONAL, type Note, type ReleaseNotes } from './release-notes';

/** What a version adds to the changelog of its repository. */
export type ChangelogEntry = { path: string; text: string };

type Kind = 'features' | 'fixes' | 'others';

type Style = {
  heading: (version: string, date: string) => string;
  sections: Record<Kind, string>;
  item: (note: Note) => string;
  /** Whether a blank line goes under each heading, or before every section but the first. */
  spaced: boolean;
  separated: boolean;
};

const VERSION_HEADING = /^##\s+\[?(v?)(\d+\.\d+\.\d+[\w.+-]*)\]?(.*)$/;
const VERSION_TEXT = /v?\d+\.\d+\.\d+[\w.+-]*/;
const DATE = /\d{4}-\d{2}-\d{2}/;
const SECTION = /^###\s+(.+?)\s*$/;
const ITEM = /^([-*]\s+)(.+?)(\s*[-–—]?\s*\(?)#\d+(\)?)\s*$/;
const kinds: Kind[] = ['features', 'fixes', 'others'];
const sectionNames: Record<Kind, RegExp> = {
  features: /^(feat|func|noved|added|añadid|new)/i,
  fixes: /^(fix|bug|arregl|correc)/i,
  others: /^(dev|chang|cambi|chore|other|otro|intern|manten)/i,
};
const defaultSections: Record<Kind, string> = {
  features: 'Funciones',
  fixes: 'Arreglos',
  others: 'Cambios',
};

const isVersion = (line: string) => VERSION_HEADING.test(line);

/** The next entry, written as the ones that the file already has. */
export function addToChangelog(
  content: string | null,
  { version, date, notes }: { version: string; date: string; notes: ReleaseNotes },
): { content: string; text: string } | null {
  if (kinds.every((kind) => notes[kind].length === 0)) return null;
  const newline = content?.includes('\r\n') ? '\r\n' : '\n';
  const lines = content?.trim() ? content.split(/\r?\n/) : ['# Changelog', ''];
  const style = styleOf(lines);
  const first = lines.findIndex(isVersion);
  const number = version.replace(/^v/, '');
  const at = lines.findIndex((line) => VERSION_HEADING.exec(line)?.[2] === number);

  if (at >= 0) {
    const next = lines.findIndex((line, index) => index > at && /^##?\s/.test(line));
    const end = next < 0 ? lines.length : next;
    const started = lines.slice(at, end);
    const entry = complete(started, notes, style, style.heading(version, date));
    if (entry.join('\n') === trimmed(started).join('\n')) return null;
    lines.splice(at, end - at, ...entry, '');
    return { content: joined(lines, newline), text: entry.join('\n') };
  }

  const entry = [style.heading(version, date), ...sectionsOf(notes, style)];
  if (first >= 0) lines.splice(first, 0, ...entry, '');
  else lines.splice(0, lines.length, ...trimmed(lines), '', ...entry);
  return { content: joined(lines, newline), text: entry.join('\n') };
}

const joined = (lines: string[], newline: string) => `${trimmed(lines).join(newline)}${newline}`;

const trimmed = (lines: string[]) =>
  lines.slice(0, lines.findLastIndex((line) => line.trim() !== '') + 1);

function sectionsOf(notes: ReleaseNotes, style: Style) {
  return kinds
    .filter((kind) => notes[kind].length > 0)
    .flatMap((kind, index) => [
      ...((index === 0 ? style.spaced : style.separated) ? [''] : []),
      ...sectionOf(style.sections[kind], notes[kind], style),
    ]);
}

const sectionOf = (name: string, notes: Note[], { spaced, item }: Style) => [
  `### ${name}`,
  ...(spaced ? [''] : []),
  ...notes.map(item),
];

/** Somebody had already started the entry, so it only gets what it does not mention. */
function complete(started: string[], notes: ReleaseNotes, style: Style, heading: string) {
  const [own = '', ...rest] = trimmed(started);
  const entry = [DATE.test(own) ? own : heading, ...rest];
  const isWritten = ({ title, subject, pullRequest }: Note) =>
    pullRequest
      ? new RegExp(`#${pullRequest}\\b`).test(entry.join('\n'))
      : [title, subject].some((text) => text && entry.join('\n').includes(text));
  for (const kind of kinds) {
    const missing = notes[kind].filter((note) => !isWritten(note));
    if (missing.length === 0) continue;
    const at = entry.findIndex((line) => sectionNames[kind].test(SECTION.exec(line)?.[1] ?? ''));
    if (at < 0) {
      entry.push(
        ...(style.separated ? [''] : []),
        ...sectionOf(style.sections[kind], missing, style),
      );
      continue;
    }
    const next = entry.findIndex((line, index) => index > at && SECTION.test(line));
    const end = trimmed(entry.slice(0, next < 0 ? entry.length : next)).length;
    entry.splice(end, 0, ...missing.map(style.item));
  }
  return entry;
}

function styleOf(lines: string[]): Style {
  const headings = lines.filter(isVersion);
  const model = headings.find((line) => DATE.test(line));
  const prefix = model && VERSION_HEADING.exec(model)?.[1];
  const names = lines.flatMap((line) => SECTION.exec(line)?.[1] ?? []);
  const items = lines.flatMap((line) => {
    const found = ITEM.exec(line);
    return found ? [found] : [];
  });
  const [, bullet = '- ', , before = ' (', after = ')'] = items[0] ?? [];
  const isRaw =
    items.filter(([, , text = '']) => CONVENTIONAL.test(text)).length * 2 > items.length;
  const isBlankAt = (index: number) => lines[index]?.trim() === '';
  const sectionLines = lines.flatMap((line, index) => (SECTION.test(line) ? [index] : []));
  const later = sectionLines.filter((index) => {
    const above = lines.slice(0, index).findLast((line) => line.trim() !== '');
    return above !== undefined && !isVersion(above);
  });
  const most = (found: number[], matches: (index: number) => boolean) =>
    found.filter(matches).length * 2 > found.length;
  return {
    heading: (version, date) =>
      (model ?? '## [0.0.0] - 0000-00-00')
        .replace(VERSION_TEXT, model ? `${prefix}${version.replace(/^v/, '')}` : version)
        .replace(DATE, date),
    sections: Object.fromEntries(
      kinds.map((kind) => [
        kind,
        names.find((name) => sectionNames[kind].test(name)) ?? defaultSections[kind],
      ]),
    ) as Record<Kind, string>,
    item: ({ title, subject, pullRequest }) =>
      `${bullet}${isRaw ? (subject ?? title) : title}${pullRequest ? `${before}#${pullRequest}${after}` : ''}`,
    spaced: most(sectionLines, (index) => isBlankAt(index + 1)),
    separated: later.length === 0 || most(later, (index) => isBlankAt(index - 1)),
  };
}
