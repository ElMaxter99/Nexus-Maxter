import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SetupNotes } from '../scripts/setup/notes';
import { parseSubdomain } from '../scripts/setup/subdomain';

describe('the subdomain typed in the setup command', () => {
  it.each([
    ['lucia', 'lucia'],
    ['  Lucia-Dev ', 'lucia-dev'],
    ['lucia.workers.dev', 'lucia'],
    ['https://nexus.lucia.workers.dev/', 'lucia'],
    ['nexus', 'nexus'],
    ['a'.repeat(63), 'a'.repeat(63)],
  ])('reads %j', (answer, subdomain) => {
    expect(parseSubdomain(answer)).toBe(subdomain);
  });

  it.each(['', 'maría', 'lucia lopez', '-lucia', 'lucia-', 'lucia.dev', 'a'.repeat(64)])(
    'rejects %j',
    (answer) => {
      expect(parseSubdomain(answer)).toBeUndefined();
    },
  );
});

describe('the copy that the setup command leaves', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'nexus-notes-'));
  });
  afterEach(() => rmSync(home, { recursive: true }));

  it('adds to what it already had and replaces what changes', () => {
    const notes = new SetupNotes('https://nexus.lucia.workers.dev', home);
    expect(notes.exist).toBe(false);
    notes.save({ Dirección: 'https://nexus.lucia.workers.dev', ACCESS_KEY: 'old+/=' });
    expect(notes.save({ ACCESS_KEY: 'new+/=', 'GitHub App': 'nexus-lucia' })).toBe(true);
    expect(readFileSync(notes.path, 'utf8').split('\n').slice(3)).toEqual([
      'Dirección: https://nexus.lucia.workers.dev',
      'ACCESS_KEY: new+/=',
      'GitHub App: nexus-lucia',
      '',
    ]);
  });

  it('is only readable by its owner', () => {
    const notes = new SetupNotes('https://nexus.lucia.workers.dev', home);
    notes.save({ ACCESS_KEY: 'key' });
    expect(statSync(notes.path).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, 'nexus-initial-setup')).mode & 0o777).toBe(0o700);
  });

  it('keeps each installation apart', () => {
    const first = new SetupNotes('https://nexus.lucia.workers.dev', home);
    const second = new SetupNotes('https://nexus.marta.workers.dev', home);
    first.save({ ACCESS_KEY: 'first' });
    second.save({ ACCESS_KEY: 'second' });
    expect(readFileSync(first.path, 'utf8')).toContain('ACCESS_KEY: first');
  });

  it('says when it could not be saved', () => {
    writeFileSync(join(home, 'nexus-initial-setup'), '');
    expect(new SetupNotes('https://nexus.lucia.workers.dev', home).save({ a: 'b' })).toBe(false);
  });
});
