import { z } from 'zod';
import type { Files } from '../domain/configuration';
import { Problem } from '../http/problem';
import { request } from './github';
import { read } from './request';

const blob = z.object({ text: z.string().nullish() }).nullish();
const reading = z.object({ data: z.object({ repository: z.unknown() }) });

const REGISTRY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    isPrivate
    defaultBranchRef { name target { oid } }
    registry: object(expression: "HEAD:registry.yaml") { ... on Blob { text } }
  }
}`;

export type Registry = { isPrivate: boolean; branch: string; commit: string; text: string | null };

export async function readRegistry(token: string, repository: string): Promise<Registry | null> {
  const found = await ask(
    token,
    repository,
    REGISTRY,
    {},
    z.object({
      isPrivate: z.boolean(),
      defaultBranchRef: z
        .object({ name: z.string(), target: z.object({ oid: z.string() }) })
        .nullable(),
      registry: blob,
    }),
  );
  if (!found?.defaultBranchRef) return null;
  const { isPrivate, defaultBranchRef, registry } = found;
  return {
    isPrivate,
    branch: defaultBranchRef.name,
    commit: defaultBranchRef.target.oid,
    text: registry?.text ?? null,
  };
}

const ENVIRONMENT = `query(
  $owner: String!, $name: String!, $registry: String!,
  $config: String!, $manifest: String!, $signature: String!, $secrets: String!
) {
  repository(owner: $owner, name: $name) {
    registry: object(expression: $registry) { ...B }
    config: object(expression: $config) { ...B }
    manifest: object(expression: $manifest) { ...B }
    signature: object(expression: $signature) { ...B }
    secrets: object(expression: $secrets) {
      ... on Tree { entries { name object { ...B } } }
    }
  }
}
fragment B on Blob { text }`;

export type EnvironmentFiles = {
  files: Files;
  manifest: string | null;
  signature: string | null;
  registry: string | null;
};

export async function readEnvironment(
  token: string,
  repository: string,
  path: string,
  commit: string,
): Promise<EnvironmentFiles> {
  const found = await ask(
    token,
    repository,
    ENVIRONMENT,
    {
      registry: `${commit}:registry.yaml`,
      config: `${commit}:${path}/config.env`,
      manifest: `${commit}:${path}/manifest.json`,
      signature: `${commit}:${path}/manifest.sig`,
      secrets: `${commit}:${path}/secrets`,
    },
    z.object({
      registry: blob,
      config: blob,
      manifest: blob,
      signature: blob,
      secrets: z
        .object({ entries: z.array(z.object({ name: z.string(), object: blob })).optional() })
        .nullish(),
    }),
  );
  const files: Files = new Map();
  if (found?.config) files.set('config.env', found.config.text ?? '');
  for (const { name, object } of found?.secrets?.entries ?? []) {
    files.set(`secrets/${name}`, object?.text ?? '');
  }
  return {
    files,
    manifest: found?.manifest?.text ?? null,
    signature: found?.signature?.text ?? null,
    registry: found?.registry?.text ?? null,
  };
}

const HISTORY = `query(
  $owner: String!, $name: String!, $directory: String!, $config: String!, $manifest: String!,
  $count: Int!
) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef {
      target {
        ... on Commit {
          history(path: $directory, first: $count) {
            nodes {
              oid
              author { name }
              config: file(path: $config) { object { ...B } }
              manifest: file(path: $manifest) { object { ...B } }
            }
          }
        }
      }
    }
  }
}
fragment B on Blob { text }`;

const file = z.object({ object: blob }).nullish();

export type PastFiles = { commit: string; author: string | null; config: string; manifest: string };

/** The last times that a version was published, starting with the newest. */
export async function readHistory(
  token: string,
  repository: string,
  path: string,
  count: number,
): Promise<PastFiles[]> {
  const manifest = `${path}/manifest.json`;
  const found = await ask(
    token,
    repository,
    HISTORY,
    { directory: manifest, config: `${path}/config.env`, manifest, count },
    z.object({
      defaultBranchRef: z
        .object({
          target: z.object({
            history: z.object({
              nodes: z.array(
                z.object({
                  oid: z.string(),
                  author: z.object({ name: z.string().nullish() }).nullish(),
                  config: file,
                  manifest: file,
                }),
              ),
            }),
          }),
        })
        .nullable(),
    }),
  );
  return (found?.defaultBranchRef?.target.history.nodes ?? []).map((node) => ({
    commit: node.oid,
    author: node.author?.name ?? null,
    config: node.config?.object?.text ?? '',
    manifest: node.manifest?.object?.text ?? '',
  }));
}

async function ask<Schema extends z.ZodType>(
  token: string,
  repository: string,
  query: string,
  variables: Record<string, unknown>,
  schema: Schema,
): Promise<z.infer<Schema> | null> {
  const [owner, name] = repository.split('/');
  const { data } = await read(
    await request(token, 'POST', '/graphql', { query, variables: { owner, name, ...variables } }),
    reading,
  );
  const found = schema.nullable().safeParse(data.repository ?? null);
  if (!found.success) throw new Problem('providerRejected', { reason: 'unreachable' });
  return found.data;
}
