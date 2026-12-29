import { describe, expect, it } from 'vitest';
import { addToChangelog } from '../src/domain/changelog';
import type { Note, ReleaseNotes } from '../src/domain/release-notes';

const note = (title: string, pullRequest: number | null = null, subject?: string): Note => ({
  title,
  ...(subject && { subject }),
  pullRequest,
  commit: 'a',
});
const notes = (changes: Partial<ReleaseNotes> = {}): ReleaseNotes => ({
  features: [note('Mapa por provincia', 441, 'feat(map): mapa por provincia')],
  fixes: [note('Precio vacío en Ceuta', 438, 'fix: precio vacío en Ceuta')],
  others: [note('Quitar el endpoint antiguo')],
  truncated: false,
  ...changes,
});
const add = (content: string | null, found = notes(), version = 'v1.30.0') =>
  addToChangelog(content, { version, date: '2026-12-29', notes: found });

describe('the changelog', () => {
  it('starts when there is none', () => {
    const text = [
      '## [v1.30.0] - 2026-12-29',
      '### Funciones',
      '- Mapa por provincia (#441)',
      '',
      '### Arreglos',
      '- Precio vacío en Ceuta (#438)',
      '',
      '### Cambios',
      '- Quitar el endpoint antiguo',
    ].join('\n');
    expect(add(null)).toEqual({ content: `# Changelog\n\n${text}\n`, text });
    expect(add('')?.text).toBe(text);
    expect(add(null, notes(), '1.30.0')?.text).toMatch(/^## \[1\.30\.0\] - /);
  });

  it('follows the names, the marks and the titles that it already has', () => {
    const before = [
      '# Changelog',
      '',
      '## [v1.29.1] - 2026-12-22',
      '### Fix',
      '- fix(deps): actualizar axios- #424',
      '',
      '## [v1.29.0] - 2026-12-07',
      '### Feat',
      '- feat(alerts): desglose por tipo- #421',
      '### Dev',
      '- [Snyk] Security upgrade- #414',
      '',
    ].join('\n');
    const entry = [
      '## [v1.30.0] - 2026-12-29',
      '### Feat',
      '- feat(map): mapa por provincia- #441',
      '### Fix',
      '- fix: precio vacío en Ceuta- #438',
      '### Dev',
      '- Quitar el endpoint antiguo',
    ].join('\n');
    expect(add(before)).toEqual({
      text: entry,
      content: before.replace('## [v1.29.1]', `${entry}\n\n## [v1.29.1]`),
    });
  });

  it('follows another way of writing the date, the spaces and the lines', () => {
    const before =
      '# Changelog\r\n\r\n## v1.0.0 — 2026-10-06\r\n\r\n### Funcionalidades\r\n\r\n- Entrar (#1)\r\n';
    const { content = '', text } = add(before, notes({ others: [] })) ?? {};
    expect(text).toBe(
      [
        '## v1.30.0 — 2026-12-29',
        '',
        '### Funcionalidades',
        '',
        '- Mapa por provincia (#441)',
        '',
        '### Arreglos',
        '',
        '- Precio vacío en Ceuta (#438)',
      ].join('\n'),
    );
    expect(content.replaceAll('\r\n', '')).not.toContain('\n');
    expect(content.endsWith('- Entrar (#1)\r\n')).toBe(true);
  });

  it('completes the entry that somebody started, once', () => {
    const before = [
      '# Changelog',
      '',
      '## [v1.30.0] - WIP',
      '### Feat',
      '- Mapa, con todas las provincias (#441)',
      '',
      '## [v1.29.1] - 2026-12-22',
      '### Fix',
      '- Axios (#424)',
      '',
    ].join('\n');
    const done = add(before);
    expect(done?.text).toBe(
      [
        '## [v1.30.0] - 2026-12-29',
        '### Feat',
        '- Mapa, con todas las provincias (#441)',
        '',
        '### Fix',
        '- Precio vacío en Ceuta (#438)',
        '',
        '### Cambios',
        '- Quitar el endpoint antiguo',
      ].join('\n'),
    );
    expect(done?.content.endsWith('\n\n## [v1.29.1] - 2026-12-22\n### Fix\n- Axios (#424)\n')).toBe(
      true,
    );
    expect(add(done?.content ?? null)).toBeNull();
  });

  it('is left alone without changes', () => {
    expect(add(null, notes({ features: [], fixes: [], others: [] }))).toBeNull();
  });
});
