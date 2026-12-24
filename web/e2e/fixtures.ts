import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';
import type { TestAccount } from './server';

export const PASSWORD = 'una frase larga y mía';
type Created = { id: string; secret: string; recoveryCodes: string[] };

export class Nexus {
  constructor(
    readonly page: Page,
    private readonly suffix: string,
  ) {}

  name(username: string) {
    return `${username}-${this.suffix}`;
  }

  async account(account: TestAccount): Promise<Created & { username: string }> {
    const username = this.name(account.username);
    const response = await this.page.request.post('/test/accounts', {
      data: { ...account, username },
    });
    expect(response.ok()).toBe(true);
    return { username, ...(await response.json()) };
  }

  async mailed(username: string, previous = '') {
    let code = '';
    await expect
      .poll(async () => {
        code = await (await this.page.request.get(`/test/mail/${username}@example.com`)).text();
        return code !== '' && code !== previous;
      })
      .toBe(true);
    return code;
  }

  async authenticator(secret: string) {
    return (await this.page.request.get(`/test/authenticator/${secret}`)).text();
  }

  async signIn({ username, secret }: { username: string; secret?: string }) {
    const { page } = this;
    await page.goto('/login');
    await page.getByLabel('Usuario o correo').fill(username);
    await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Segundo factor' })).toBeVisible();
    const code = secret ? await this.authenticator(secret) : await this.mailed(username);
    await page.getByLabel('Código').fill(code);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Principal' })).toBeAttached();
  }

  async expectAccessible() {
    for (const colorScheme of ['light', 'dark'] as const) {
      await this.page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await this.page.evaluate(async () => {
        const nextFrame = () => new Promise(requestAnimationFrame);
        let stillFrames = 0;
        while (stillFrames < 3) {
          const animations = document.getAnimations();
          await Promise.allSettled(animations.map(({ finished }) => finished));
          stillFrames = animations.length > 0 ? 0 : stillFrames + 1;
          await nextFrame();
        }
      });
      const { violations } = await new AxeBuilder({ page: this.page }).analyze();
      expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
      const overflow = await this.page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    }
  }
}

export const test = base.extend<{ nexus: Nexus }>({
  nexus: async ({ page, context }, use, info) => {
    const suffix = `${info.project.name[0]}${info.workerIndex}${Math.random().toString(36).slice(2, 8)}`;
    await context.setExtraHTTPHeaders({ 'x-test-address': randomAddress() });
    await page.route('https://api.pwnedpasswords.com/**', (route) =>
      route.fulfill({
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        body: '',
      }),
    );
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
        problems.push(message.text());
    });
    await use(new Nexus(page, suffix));
    expect(problems).toEqual([]);
  },
});

export { expect };

function randomAddress() {
  const part = () => Math.floor(Math.random() * 254) + 1;
  return `10.${part()}.${part()}.${part()}`;
}
