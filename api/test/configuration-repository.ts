import { expect } from 'vitest';
import { type Call, failure, type Reply } from './network';

const CONFIG_REPO = 'https://api.github.com/repos/demo/nexus-config';
export const age = (text: string) =>
  `-----BEGIN AGE ENCRYPTED FILE-----\n${btoa(text)}\n-----END AGE ENCRYPTED FILE-----\n`;

export const registry = (server = 'age1server') => `
version: 1
recipients: { recovery: age1recovery, viewer: age1viewer }
projects:
  demo:
    services:
      api:
        repo: Demo/API
        environments:
          pre: { target: server, recipient: ${server} }
`;
export const spec = `
version: 1
services:
  api:
    variables:
      LOG_LEVEL:
      CORS_ORIGINS: { optional: true }
      ORS_API_KEY: { secret: true }
      ENCRYPTION_KEY: { secret: true, view: never }
      API_PORT: { default: 3303 }
`;

type Commit = { sha: string; author: string; files: Record<string, string> };

/** The private repository that keeps the configuration, as GitHub would show it. */
export function configurationRepository() {
  const commits: Commit[] = [
    { sha: '0'.repeat(40), author: 'Maxter', files: { 'registry.yaml': registry() } },
  ];
  const state = { isPrivate: true, spec: spec as string | null, stale: false };
  const head = () => commits.at(-1) as Commit;
  const at = (expression: string) => {
    const [sha = '', path = ''] = expression.split(/:(.*)/s);
    const commit = commits.find((one) => one.sha === sha);
    const text = commit?.files[path];
    return text === undefined ? null : { text };
  };
  const filesIn = (expression: string) => {
    const [sha, path] = expression.split(/:(.*)/s);
    const files = commits.find((one) => one.sha === sha)?.files ?? {};
    const entries = Object.entries(files)
      .filter(([name]) => name.startsWith(`${path}/`))
      .map(([name, text]) => ({ name: name.replace(`${path}/`, ''), object: { text } }));
    return entries.length > 0 ? { entries } : null;
  };

  function graphql({ body }: Call) {
    const { query, variables } = JSON.parse(body);
    if (query.startsWith('mutation')) {
      const [update] = variables.input.refUpdates;
      if (state.stale || update.beforeOid !== head().sha) {
        return { data: {}, errors: [{ message: 'Reference update failed' }] };
      }
      commits.push(pending.find(({ sha }) => sha === update.afterOid) as Commit);
      return { data: {} };
    }
    expect(variables).toMatchObject({ owner: 'demo', name: 'nexus-config' });
    if (query.includes('history(')) {
      const nodes = commits
        .filter(({ files }, index) => {
          const path = variables.manifest;
          return files[path] !== commits[index - 1]?.files[path];
        })
        .toReversed()
        .map(({ sha, author, files }) => ({
          oid: sha,
          author: { name: author },
          config: files[variables.config] ? { object: { text: files[variables.config] } } : null,
          manifest: { object: { text: files[variables.manifest] } },
        }));
      return { data: { repository: { defaultBranchRef: { target: { history: { nodes } } } } } };
    }
    if (query.includes('isPrivate')) {
      const text = head().files['registry.yaml'];
      return {
        data: {
          repository: {
            isPrivate: state.isPrivate,
            defaultBranchRef: { name: 'master', target: { oid: head().sha } },
            registry: text ? { text } : null,
          },
        },
      };
    }
    return {
      data: {
        repository: {
          registry: at(variables.registry),
          config: at(variables.config),
          manifest: at(variables.manifest),
          secrets: filesIn(variables.secrets),
        },
      },
    };
  }

  const trees: Record<string, string>[] = [];
  const pending: Commit[] = [];
  const replies: Record<string, Reply> = {
    'POST https://api.github.com/graphql': graphql,
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    [`GET ${CONFIG_REPO}`]: { node_id: 'R_2' },
    'GET https://api.github.com/repos/demo/api/contents/nexus.yaml': () =>
      state.spec ? new Response(state.spec) : failure(404),
    [`POST ${CONFIG_REPO}/git/trees`]: ({ body }: Call) => {
      const files = { ...head().files };
      for (const { path, content, sha } of JSON.parse(body).tree) {
        if (sha === null) delete files[path];
        else files[path] = content;
      }
      return { sha: `tree-${trees.push(files) - 1}` };
    },
    [`POST ${CONFIG_REPO}/git/commits`]: ({ body }: Call) => {
      const { tree, author } = JSON.parse(body);
      const sha = String(commits.length + pending.length).padStart(40, '0');
      const files = trees[Number(tree.replace('tree-', ''))] ?? {};
      pending.push({ sha, author: author.name, files });
      return { sha };
    },
  };
  const commitReads = new Proxy(replies, {
    get: (target, key: string) =>
      target[key] ??
      (key.startsWith(`GET ${CONFIG_REPO}/git/commits/`) ? { tree: { sha: 'tree' } } : undefined),
  });
  return { commits, head, state, replies: commitReads };
}
