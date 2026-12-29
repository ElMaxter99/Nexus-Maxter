import { identityToRecipient } from 'age-encryption';
import { openText, sealText } from './age';
import { createCode, groupsOf, openCode, readCode, writtenCode } from './recovery-code';

describe('recovery code', () => {
  it('is written in six groups that are easy to copy', () => {
    const code = createCode();
    expect(writtenCode(code)).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){5}[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(groupsOf(code)).toHaveLength(6);
    expect(createCode()).not.toBe(code);
  });

  it('is understood however it is typed', () => {
    const code = '7KQ2MX94TBH3WPC9RVA6JD5FN01YE2';
    expect(readCode(writtenCode(code))).toBe(code);
    expect(readCode(' 7kq2m x94tb h3wpc 9rva6 jd5fn olye2 ')).toBe(code);
    expect(readCode(code.slice(1))).toBeUndefined();
    expect(readCode(`U${code.slice(1)}`)).toBeUndefined();
  });

  it('always opens the same secrets', async () => {
    const code = createCode();
    const { identity, recipient } = await openCode(code);
    expect(await identityToRecipient(identity)).toBe(recipient);
    const sealed = await sealText('ejemplo', [recipient]);
    expect(await openText(sealed, (await openCode(code)).identity)).toBe('ejemplo');
    const other = await openCode(createCode());
    await expect(openText(sealed, other.identity)).rejects.toThrow();
  });

  it('gives the same key in every version of Nexus', async () => {
    const { recipient } = await openCode('7KQ2MX94TBH3WPC9RVA6JD5FN01YE2');
    expect(recipient).toMatchInlineSnapshot(
      `"age1ey0h22fh4kheyu2tgdwlc7p8d8vj3t995yk5lkxlez6paja3gdgsjet92n"`,
    );
  });
});
