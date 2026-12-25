import { accessCodeIn, approvalLink } from './access-link';

describe('accessCodeIn', () => {
  const code = 'AbCdEfGhIjKlMnOpQr_t-v';

  it('finds the code of a Nexus link', () => {
    expect(accessCodeIn(approvalLink(code))).toBe(code);
  });

  it.each([
    'hola',
    `https://otra.example/approve#${code}`,
    `${location.origin}/projects#${code}`,
    `${location.origin}/approve#corto`,
    `${location.origin}/approve?code=${code}`,
  ])('ignores %s', (text) => {
    expect(accessCodeIn(text)).toBeNull();
  });
});
