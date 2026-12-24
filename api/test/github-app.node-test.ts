import { afterEach, describe, expect, it, vi } from 'vitest';
import { appManifest, createGitHubApp, storeGitHubApp } from '../scripts/setup/github-app';
import { quote } from '../scripts/wrangler';
import { readIntegration } from '../src/integrations/settings';
import { openDatabase } from '../src/runtime/node-database';
import { SecretCipher } from '../src/security/secret-cipher';
import { createTestServices, ORIGIN } from './support';

const CREATED = {
  id: 7,
  slug: 'nexus-demo',
  client_id: 'client',
  client_secret: 'secret',
  pem: 'private',
  webhook_secret: null,
};

afterEach(() => vi.unstubAllGlobals());

describe('the GitHub App made by the setup command', () => {
  it('returns to Nexus after installing and authorizing', () => {
    expect(appManifest(ORIGIN, 'http://localhost:1/created')).toMatchObject({
      setup_url: `${ORIGIN}/connect/github`,
      callback_urls: [`${ORIGIN}/connect/github`],
      hook_attributes: { active: false },
    });
  });

  it('only takes the code that answers its own request', async () => {
    const browse = globalThis.fetch;
    const exchange = vi.fn(async (_url: string) => Response.json(CREATED));
    vi.stubGlobal('fetch', exchange);
    let forged = 0;
    const app = await createGitHubApp(ORIGIN, async (url) => {
      const state = (await (await browse(url)).text()).match(/state=(\w+)/)?.[1];
      forged = (await browse(`${url}created?code=forged&state=other`)).status;
      await browse(`${url}created?code=good&state=${state}`);
    });
    expect(forged).toBe(404);
    expect(exchange).toHaveBeenCalledOnce();
    expect(exchange.mock.calls[0]?.[0]).toContain('/good/conversions');
    expect(app).toMatchObject({ appId: '7', slug: 'nexus-demo', privateKey: 'private' });
    expect(app.webhookSecret).toHaveLength(64);
  });

  it('is readable by Nexus with the same key', async () => {
    const database = openDatabase(':memory:');
    const { services } = await createTestServices(database);
    const key = btoa('k'.repeat(32));
    const app = {
      appId: '7',
      slug: 'nexus-demo',
      clientId: 'client',
      clientSecret: "it's",
      privateKey: 'private',
      webhookSecret: 'hook',
    };
    const execute = (statement: string) => {
      database.$client.exec(statement);
      return [];
    };
    await storeGitHubApp(execute, key, app);
    const cipher = await SecretCipher.fromBase64Key(key);
    expect(await readIntegration({ ...services, cipher }, 'github')).toEqual(app);
  });

  it('escapes the text of a statement', () => {
    expect(quote("d'Artagnan")).toBe("'d''Artagnan'");
  });
});
