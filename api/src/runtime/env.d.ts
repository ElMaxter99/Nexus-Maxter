interface Env {
  DB: D1Database;
  CREDENTIALS_KEY: string;
  ACCESS_KEY: string;
  APP_ORIGIN: string;
  NEXUS_REPOSITORY?: string;
}

declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    TEST_MIGRATIONS: import('cloudflare:test').D1Migration[];
  }
}
