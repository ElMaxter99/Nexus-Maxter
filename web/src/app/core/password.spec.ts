import { TestBed } from '@angular/core/testing';
import { deriveProof, Passwords } from './password';

const leaked = '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8';

function respond(body: string, status = 200) {
  const lookup = vi.fn(async (_: string) => new Response(body, { status }));
  vi.stubGlobal('fetch', lookup);
  return lookup;
}

describe('Passwords', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('derives the published PBKDF2 vector', async () => {
    expect(await deriveProof('password', btoa('salt'), 1)).toBe(
      'Eg+2z/z4syxD5yJSVsT4N6hlSMkszDVICAWYfLcL4Xs=',
    );
  });

  it('derives the same proof for equivalent accents', async () => {
    const salt = btoa('salt');
    expect(await deriveProof('canción', salt, 1)).toBe(await deriveProof('cancio\u0301n', salt, 1));
  });

  it('recognises a leaked password sending only five characters of its hash', async () => {
    const lookup = respond(`${'0'.repeat(35)}:3\r\n${leaked.slice(5)}:52`);
    expect(await TestBed.inject(Passwords).isKnown('password')).toBe(true);
    expect(lookup.mock.calls[0]?.[0]).toBe('https://api.pwnedpasswords.com/range/5BAA6');
  });

  it('ignores the padding rows', async () => {
    respond(`${leaked.slice(5)}:0`);
    expect(await TestBed.inject(Passwords).isKnown('password')).toBe(false);
  });

  it('does not block anyone when the lookup fails', async () => {
    respond('', 503);
    expect(await TestBed.inject(Passwords).isKnown('password')).toBe(false);
  });
});
