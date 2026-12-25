import { MINIMUM_LENGTH } from './password';
import { temporaryPassword } from './temporary-password';

describe('temporaryPassword', () => {
  it('has three words and four digits, and does not repeat', () => {
    const created = Array.from({ length: 50 }, temporaryPassword);
    for (const password of created) {
      expect(password).toMatch(/^[a-z]+-[a-z]+-[a-z]+-\d{4}$/);
      expect(password.length).toBeGreaterThanOrEqual(MINIMUM_LENGTH);
    }
    expect(new Set(created).size).toBe(created.length);
  });
});
