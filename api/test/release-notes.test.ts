import { describe, expect, it } from 'vitest';
import { mentions, releaseNotes, type SourceCommit } from '../src/domain/release-notes';
import { listVersions, type Release } from '../src/domain/versions';

const commit = (sha: string, message: string, ...parents: string[]): SourceCommit => ({
  sha,
  message,
  parents,
});

describe('release notes', () => {
  it('read squashed pull requests and group them', () => {
    const notes = releaseNotes([
      commit('a', 'feat(ingestion): resumen por fuente (#428)', 'base'),
      commit('b', 'fix(deps): actualizar collectors con axios 1.22 (Snyk) (#429)', 'a'),
      commit('c', 'ci: add release workflow (#430)', 'b'),
      commit('d', 'Mapa más rápido (#431)', 'c'),
    ]);

    expect(notes.features).toEqual([
      { title: 'Mapa más rápido', pullRequest: 431, commit: 'd' },
      { title: 'Resumen por fuente', pullRequest: 428, commit: 'a' },
    ]);
    expect(notes.fixes).toEqual([
      { title: 'Actualizar collectors con axios 1.22 (Snyk)', pullRequest: 429, commit: 'b' },
    ]);
    expect(notes.others.map(({ title }) => title)).toEqual(['Add release workflow']);
  });

  it('name a merged pull request once and hide its commits', () => {
    const notes = releaseNotes([
      commit('w1', 'empieza', 'base'),
      commit('w2', 'arregla la prueba', 'w1'),
      commit('m', 'Merge pull request #12 from ana/avisos\n\nfeat: avisos de zona', 'base', 'w2'),
      commit('d', 'Sube la versión a 1.3.0', 'm'),
    ]);

    expect(notes.features).toEqual([{ title: 'Avisos de zona', pullRequest: 12, commit: 'm' }]);
    expect(notes.others).toEqual([
      { title: 'Sube la versión a 1.3.0', pullRequest: null, commit: 'd' },
    ]);
  });

  it('look inside a branch merged without a pull request', () => {
    const notes = releaseNotes([
      commit('a', 'feat: trayectos (#5)', 'base'),
      commit('b', 'fix: tildes (#6)', 'a'),
      commit('m', "Merge remote-tracking branch 'origin/develop' into staging", 'staging', 'b'),
    ]);

    expect(notes.features.map(({ pullRequest }) => pullRequest)).toEqual([5]);
    expect(notes.fixes.map(({ pullRequest }) => pullRequest)).toEqual([6]);
    expect(notes.others).toEqual([]);
  });

  it('are found without accents or capitals', () => {
    const notes = releaseNotes([commit('a', 'feat: histórico de ingestas (#1)', 'base')]);

    expect(mentions(notes, 'v1.0.0', 'HISTORICO')).toBe(true);
    expect(mentions(notes, 'v1.0.0', 'v1.0')).toBe(true);
    expect(mentions(null, 'v1.0.0', 'mapa')).toBe(false);
  });
});

describe('versions', () => {
  const now = new Date('2026-12-24T08:00:00Z');
  const release = (number: number, sha: string, daysAgo = 1): Release => ({
    externalId: `d${number}`,
    number,
    version: null,
    commit: sha,
    title: sha,
    url: null,
    createdAt: new Date(now.getTime() - daysAgo * 24 * 60 * 60_000),
  });
  const methods = (...parameters: Parameters<typeof listVersions>) =>
    listVersions(...parameters).map(({ number, returnMethod }) => [number, returnMethod]);

  it('only return instantly to the previous one in Vercel', () => {
    const releases = [release(3, 'c'), release(2, 'b'), release(1, 'a')];

    expect(methods('vercel', releases, 'c', now)).toEqual([
      [3, null],
      [2, 'instant'],
      [1, 'build'],
    ]);
    expect(methods('vercel', releases, 'b', now)).toEqual([
      [3, 'build'],
      [2, null],
      [1, 'build'],
    ]);
  });

  it('rebuild in Render what it no longer keeps', () => {
    const releases = [7, 6, 5, 4, 3, 2, 1].map((number) =>
      release(number, `c${number}`, 8 - number),
    );

    expect(methods('render', releases, 'c7', now).slice(-2)).toEqual([
      [2, 'instant'],
      [1, 'build'],
    ]);
    const old = [release(2, 'b'), release(1, 'a', 9)];
    expect(methods('render', old, 'b', now, { renderFree: true })[1]).toEqual([1, 'build']);
    expect(methods('render', old, 'b', now)[1]).toEqual([1, 'instant']);
  });

  it('appear once after going back, keeping what each one added', () => {
    const versions = listVersions(
      'server',
      [release(1, 'a'), release(2, 'b'), release(3, 'c'), release(4, 'b')],
      'b',
      now,
    );

    expect(
      versions.map(({ number, active, previousCommit }) => [number, active, previousCommit]),
    ).toEqual([
      [4, true, 'a'],
      [3, false, 'b'],
      [1, false, null],
    ]);
  });

  it('expire in Vercel after 30 days, except the last three', () => {
    const releases = [4, 3, 2, 1].map((number) => release(number, `c${number}`, 60));

    expect(listVersions('vercel', releases, 'c4', now).map(({ expired }) => expired)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });
});
