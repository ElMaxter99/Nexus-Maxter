import semver from 'semver';

export const increments = ['patch', 'minor', 'major'] as const;
export type Increment = (typeof increments)[number];

export const VERSION = /^v\d+\.\d+\.\d+$/;
const FINAL_VERSION = /v\d+\.\d+\.\d+$/;

export const versionIn = (title: string) => FINAL_VERSION.exec(title)?.[0] ?? null;

export const isNewer = (version: string, than: string) => semver.gt(version, than);

export const newestFirst = (versions: string[]) => versions.toSorted(semver.rcompare);

/** Going back keeps the database as it is, so it is only safe within the same major version. */
export const isReversible = (from: string, to: string) => semver.major(from) === semver.major(to);

/** A number already written in `package.json` but never released counts as taken from there on. */
export function nextVersions(released: string | null, written: string) {
  const from = released ?? written;
  return increments.map((increment) => {
    const next = `v${semver.inc(from, increment)}`;
    const usable = isNewer(written, next) ? `v${semver.inc(written, increment)}` : next;
    return { increment, version: usable };
  });
}

const NAME = '[`"]?(\\w+)[`"]?';
const patterns = {
  copiedTable: /ALTER TABLE [`"]?__new_(\w+)[`"]? RENAME TO/gi,
  droppedTable: new RegExp(`DROP TABLE (?:IF EXISTS )?${NAME}`, 'gi'),
  droppedColumn: new RegExp(`DROP COLUMN ${NAME}`, 'gi'),
  copiedColumn: new RegExp(`RENAME COLUMN ${NAME} TO ${NAME}`, 'gi'),
};
const REMOVAL = /DELETE FROM|ALTER TABLE [`"]?(?!__new_)\w+[`"]? RENAME TO/i;

/**
 * SQLite changes a table or a column by copying it, dropping the old one and giving its name
 * to the copy, so what is dropped is only lost when nothing takes its name.
 */
export function onlyAdds(migration: string) {
  if (REMOVAL.test(migration)) return false;
  const found = (pattern: RegExp) => [...migration.matchAll(pattern)].map((match) => match.at(-1));
  const tables = new Set(found(patterns.copiedTable));
  const dropped = found(patterns.droppedColumn).toSorted();
  const copied = found(patterns.copiedColumn).toSorted();
  return (
    found(patterns.droppedTable).every((table) => tables.has(table)) &&
    dropped.join() === copied.join()
  );
}
