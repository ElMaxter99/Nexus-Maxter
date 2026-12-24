import { z } from 'zod';
import { repositoryName, repositoryToken } from '../connections/access';
import { Problem } from '../http/problem';
import type { Permissions } from '../providers/github';
import * as github from '../providers/github-setup';
import type { Services } from '../services';
import { findTemplate } from '../templates';
import { findDeployments, matchEnvironments } from '../templates/existing';
import { fingerprint } from '../templates/mark';
import { type Proposal, propose } from '../templates/proposal';
import type { Template } from '../templates/template';

export const target = z.object({ repository: repositoryName, template: z.string().max(40) });
export const setupRequest = target.extend({
  settings: z.record(z.string(), z.unknown()).default({}),
  replace: z.array(z.string().max(200)).max(20).default([]),
});
export const secretValue = z.object({
  repository: repositoryName,
  name: z.string().regex(/^(?!GITHUB_)[A-Z_][A-Z0-9_]{0,99}$/),
  keyId: z.string().min(1).max(100),
  encryptedValue: z
    .string()
    .max(30_000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});

type Target = z.infer<typeof target>;
type SetupRequest = z.infer<typeof setupRequest>;

const reading: Permissions = { contents: 'read', secrets: 'read' };
const writing: Permissions = { contents: 'write', pull_requests: 'write', workflows: 'write' };

export async function inspectRepository(services: Services, userId: string, request: Target) {
  const template = requireTemplate(request.template);
  const { snapshot } = await readRepository(services, userId, request.repository, template, {
    contents: 'read',
  });
  const workflows = findDeployments(snapshot.files);
  return {
    defaultBranch: snapshot.defaultBranch,
    private: snapshot.private,
    obstacles: template.obstacles(snapshot),
    scripts: scriptNames(snapshot.files['package.json']),
    workflows,
    environments: matchEnvironments(workflows),
  };
}

export async function previewSetup(services: Services, userId: string, request: SetupRequest) {
  const template = requireTemplate(request.template);
  const { snapshot, token } = await readRepository(
    services,
    userId,
    request.repository,
    template,
    reading,
  );
  const [proposal, saved] = await Promise.all([
    proposeSetup(template, request, snapshot),
    github.listSecretNames(token, request.repository),
  ]);
  return {
    obstacles: proposal.obstacles,
    files: proposal.files.map(({ path, state, written }) => ({ path, state, written })),
    secrets: proposal.secrets.map((secret) => ({ ...secret, saved: saved.includes(secret.name) })),
    environments: proposal.workflows,
  };
}

export async function openSetup(services: Services, userId: string, request: SetupRequest) {
  const { repository } = request;
  const template = requireTemplate(request.template);
  const { snapshot, commit, token } = await readRepository(
    services,
    userId,
    repository,
    template,
    writing,
  );
  const { files, obstacles, workflows } = await proposeSetup(template, request, snapshot);
  if (obstacles.length > 0) throw new Problem('repositoryNotReady');
  const written = files.filter((file) => file.written);
  if (written.length === 0) return { pullRequest: null, environments: workflows };

  const title = 'Configurar despliegues con Nexus';
  const changes = written.map(({ path, content }) => ({ path, content }));
  const head = `nexus/${template.id}-${await fingerprint(JSON.stringify(changes))}`;
  if (!(await github.branchExists(token, repository, head))) {
    const created = await github.commitFiles(token, repository, commit, title, changes);
    await github.createBranch(token, repository, head, created);
  }
  const pullRequest =
    (await github.findPullRequest(token, repository, head)) ??
    (await github.openPullRequest(token, repository, {
      title,
      body: describeChanges(written),
      head,
      base: snapshot.defaultBranch,
    }));
  return { pullRequest: { ...pullRequest, files: written.length }, environments: workflows };
}

export async function secretsKey(services: Services, userId: string, repository: string) {
  const token = await repositoryToken(services, userId, repository, { secrets: 'read' });
  return github.readSecretsKey(token, repository);
}

export async function storeSecret(
  services: Services,
  userId: string,
  { repository, ...secret }: z.infer<typeof secretValue>,
) {
  const token = await repositoryToken(services, userId, repository, { secrets: 'write' });
  await github.saveSecret(token, repository, secret);
}

function requireTemplate(id: string) {
  const template = findTemplate(id);
  if (!template) throw new Problem('invalidRequest');
  return template;
}

async function readRepository(
  services: Services,
  userId: string,
  repository: string,
  template: Template,
  permissions: Permissions,
) {
  const token = await repositoryToken(services, userId, repository, permissions);
  const state = await github.readState(token, repository, template.reads);
  if (!state) throw new Problem('notFound');
  return { ...state, token };
}

async function proposeSetup(
  template: Template,
  { settings, replace }: SetupRequest,
  snapshot: github.RepositoryState['snapshot'],
): Promise<Proposal> {
  try {
    return await propose(template, settings, snapshot, replace);
  } catch (error) {
    if (error instanceof z.ZodError) throw new Problem('invalidRequest');
    throw error;
  }
}

const manifest = z.object({ scripts: z.record(z.string(), z.string()) });

function scriptNames(content: string | undefined): string[] {
  try {
    return Object.keys(manifest.parse(JSON.parse(content ?? '')).scripts);
  } catch {
    return [];
  }
}

const describeChanges = (files: Proposal['files']) =>
  `Nexus prepara estos archivos:

${files.map(({ path, state }) => `- \`${path}\`: ${state === 'new' ? 'nuevo' : 'cambia'}`).join('\n')}

Al fusionar esta PR, Nexus podrá lanzar los despliegues.
`;
