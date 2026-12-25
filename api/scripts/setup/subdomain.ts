const SUBDOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** Also takes the whole address, in case it is copied from the example. */
export function parseSubdomain(answer: string): string | undefined {
  const name = answer
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^nexus\.(?=.)/, '')
    .replace(/\.workers\.dev$/, '');
  return SUBDOMAIN.test(name) ? name : undefined;
}

export const nexusAddress = (subdomain: string) => `https://nexus.${subdomain}.workers.dev`;
