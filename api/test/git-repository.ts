import type { Call, Reply } from './network';
import { failure } from './network';

type Snapshot = Record<string, string>;
type Commit = { parents: string[]; message: string; tree: string; files?: Snapshot | undefined };

type Heads = Record<string, string> & Partial<Record<'main' | 'develop' | 'staging', string>>;

/** A repository in GitHub, with just enough of git to merge branches and move them. */
export function gitRepository(fullName: string, { files }: { files: Record<string, string> }) {
  const base = `https://api.github.com/repos/${fullName}`;
  const commits: Record<string, Commit> = {};
  const heads: Heads = {};
  const tags: Record<string, { commit: string }> = {};
  const pullRequests: Record<string, string> = {};
  const state = { conflicts: false, isProtected: false, temporary: [] as string[] };
  let count = 0;

  const add = (message: string, parents: string[], tree = `tree-${count}`, content?: Snapshot) => {
    const sha = `c${String(count++).padStart(39, '0')}`;
    commits[sha] = { message, parents, tree, files: content };
    return sha;
  };
  const blobs: string[] = [];
  const blobOf = (text: string) => {
    if (!blobs.includes(text)) blobs.push(text);
    return `b${blobs.indexOf(text)}`;
  };
  const filesOf = (sha: string): Snapshot => {
    const { files: own, parents } = commits[sha] ?? { parents: [] };
    return own ?? (parents[0] ? filesOf(parents[0]) : files);
  };
  const history = (sha: string): Set<string> => {
    const found = new Set<string>();
    const pending = [sha];
    for (let one = pending.pop(); one; one = pending.pop()) {
      if (found.has(one)) continue;
      found.add(one);
      pending.push(...(commits[one]?.parents ?? []));
    }
    return found;
  };
  const resolve = (name: string) => heads[name] ?? tags[name]?.commit ?? name;

  function compare(call: Call) {
    const [from = '', to = ''] = decodeURIComponent(
      call.url.split('/compare/')[1]?.split('?')[0] ?? '',
    ).split('...');
    const [one, other] = [history(resolve(from)), history(resolve(to))];
    const ahead = [...other].filter((sha) => !one.has(sha)).toReversed();
    const behind = [...one].filter((sha) => !other.has(sha));
    const status =
      ahead.length && behind.length
        ? 'diverged'
        : ahead.length
          ? 'ahead'
          : behind.length
            ? 'behind'
            : 'identical';
    return {
      status,
      ahead_by: ahead.length,
      behind_by: behind.length,
      total_commits: ahead.length,
      merge_base_commit: { sha: [...other].find((sha) => one.has(sha)) },
      commits: ahead.map((sha) => ({
        sha,
        html_url: `https://github.com/${fullName}/commit/${sha}`,
        commit: { message: commits[sha]?.message, committer: null, author: null },
        parents: commits[sha]?.parents.map((parent) => ({ sha: parent })),
      })),
      files: ahead.length
        ? [
            { filename: 'src/app.ts', status: 'modified' },
            { filename: `only-${from}`, status: 'added' },
          ]
        : [],
    };
  }

  function graphql({ body }: Call) {
    const { query, variables } = JSON.parse(body);
    if (query.startsWith('mutation')) return { data: {}, ...move(variables.input.refUpdates) };
    const asked = [...query.matchAll(/p(\d+): pullRequest/g)].map(([, number]) => number);
    if (asked.length > 0) {
      const found = asked.map((number) => [`p${number}`, { title: pullRequests[number] }]);
      return { data: { repository: Object.fromEntries(found) } };
    }
    if (query.includes('refPrefix: "refs/heads/"')) {
      const nodes = Object.entries(heads).map(([name, sha]) => ({
        name,
        target: {
          messageHeadline: commits[sha]?.message,
          committedDate: new Date(Number(sha.slice(1)) * 60_000).toISOString(),
        },
      }));
      return {
        data: {
          repository: { refs: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } },
        },
      };
    }
    const oids = [...query.matchAll(/(o\d+): object\(oid: "b(\d+)"/g)];
    if (oids.length > 0) {
      const found = oids.map(([, alias, at]) => {
        const text = blobs[Number(at)] ?? '';
        return [alias, { text, isBinary: text.includes('\0'), isTruncated: false }];
      });
      return { data: { repository: Object.fromEntries(found) } };
    }
    const branches = [...query.matchAll(/(b\d+): ref\(qualifiedName: "refs\/heads\/([^"]+)"/g)];
    const entries = Object.entries(files).filter(([path]) => path.startsWith('.github/'));
    return {
      data: {
        repository: {
          ...Object.fromEntries(
            branches.map(([, alias, name]) => [
              alias,
              heads[name] ? { target: { oid: heads[name] } } : null,
            ]),
          ),
          tags: { nodes: Object.keys(tags).map((name) => ({ name })) },
          manifest: files['package.json'] ? { text: files['package.json'] } : null,
          workflows: {
            entries: entries.map(([path, text]) => ({
              name: path.split('/').pop(),
              object: { text },
            })),
          },
        },
      },
    };
  }

  function move(updates: { name: string; beforeOid: string; afterOid: string }[]) {
    const current = (name: string) =>
      name.startsWith('refs/tags/')
        ? tags[name.replace('refs/tags/', '')]?.commit
        : heads[name.replace('refs/heads/', '')];
    const stale = updates.some(
      ({ name, beforeOid }) => (current(name) ?? '0'.repeat(40)) !== beforeOid,
    );
    if (state.isProtected || stale) return { errors: [{ message: 'Reference update failed' }] };
    if (updates.some(({ afterOid }) => !commits[afterOid])) {
      return { errors: [{ message: 'Invalid object type tag, expected commit' }] };
    }
    for (const { name, afterOid } of updates) {
      if (name.startsWith('refs/tags/'))
        tags[name.replace('refs/tags/', '')] = { commit: afterOid };
      else heads[name.replace('refs/heads/', '')] = afterOid;
    }
    return {};
  }

  function answer(call: Call): unknown {
    const path = call.url.replace(base, '').split('?')[0] ?? '';
    const body = call.body ? JSON.parse(call.body) : {};
    const route = `${call.method} ${path}`;
    if (route.startsWith('GET /compare/')) return compare(call);
    if (route.startsWith('GET /contents/')) {
      const content = files[path.replace('/contents/', '')];
      return content === undefined ? failure(404) : new Response(content);
    }
    if (route.startsWith('GET /git/commits/')) {
      const sha = path.split('/').pop() ?? '';
      return { sha, message: commits[sha]?.message, tree: { sha: commits[sha]?.tree } };
    }
    if (route === 'POST /git/trees') return { sha: `tree-new-${count}` };
    if (route === 'POST /git/commits') {
      const sha = add(body.message, body.parents, body.tree);
      return { sha, tree: { sha: body.tree } };
    }
    if (route === 'POST /git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      heads[name] = body.sha;
      state.temporary.push(name);
      return { ref: body.ref };
    }
    if (route.startsWith('DELETE /git/refs/heads/')) {
      delete heads[decodeURIComponent(path.replace('/git/refs/heads/', ''))];
      return new Response(null, { status: 204 });
    }
    if (route === 'POST /merges') {
      if (state.conflicts) return failure(409, { message: 'Merge conflict' });
      if (state.isProtected) return failure(403, { message: 'Protected branch rules not met' });
      const sha = add(body.commit_message, [heads[body.base] ?? '', body.head]);
      heads[body.base] = sha;
      return Response.json({ sha, commit: { tree: { sha: commits[sha]?.tree } } }, { status: 201 });
    }
    if (route.startsWith('GET /branches/')) {
      const sha = heads[decodeURIComponent(path.replace('/branches/', ''))];
      return sha ? { commit: { sha } } : failure(404);
    }
    const commit = path.replace('/git/trees/', '');
    if (route.startsWith('GET /git/trees/') && commits[commit]?.files) {
      const tree = Object.entries(filesOf(commit)).map(([name, text]) => ({
        path: name,
        type: 'blob',
        sha: blobOf(text),
      }));
      return { tree, truncated: false };
    }
    if (route.startsWith('GET /git/trees/')) {
      return { tree: Object.keys(files).map((name) => ({ path: name, type: 'blob' })) };
    }
    if (route === 'GET /branches') return Object.keys(heads).map((name) => ({ name }));
    if (route === 'GET ') {
      return { full_name: fullName, private: true, default_branch: 'main', node_id: 'R_1' };
    }
    return undefined;
  }

  /** Answers what belongs to git and leaves the rest to the replies of the test. */
  const replies = (others: Record<string, Reply>) =>
    new Proxy(others, {
      get(target, key: string) {
        if (key in target) return target[key];
        if (key === 'POST https://api.github.com/graphql') return graphql;
        if (!key.includes(base)) return undefined;
        return (call: Call) => {
          const found = answer(call);
          if (found === undefined) throw new TypeError(`Unexpected ${key}`);
          return found;
        };
      },
    });

  return { commits, heads, tags, files, pullRequests, state, add, replies };
}
