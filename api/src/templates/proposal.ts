import { findDeployments } from './existing';
import { type Mark, readMark, sign } from './mark';
import type {
  EnvironmentWorkflows,
  Obstacle,
  RepositorySnapshot,
  SecretRequirement,
  Template,
} from './template';
import { WORKFLOWS_DIRECTORY } from './workflow';

export type FileState = 'new' | 'changed' | 'unchanged' | 'edited' | 'foreign';

export type FileProposal = {
  path: string;
  state: FileState;
  written: boolean;
  content: string;
};

export type Proposal = {
  obstacles: Obstacle[];
  files: FileProposal[];
  secrets: SecretRequirement[];
  workflows: EnvironmentWorkflows;
};

export async function propose(
  template: Template,
  settings: unknown,
  repository: RepositorySnapshot,
  replace: string[] = [],
): Promise<Proposal> {
  const output = template.build(settings, repository);
  const files = await Promise.all(
    output.files.map(async ({ path, content, ownership }): Promise<FileProposal> => {
      const current = repository.files[path];
      if (ownership === 'starter') {
        const state = current === undefined ? 'new' : 'unchanged';
        return { path, state, written: state === 'new', content: current ?? content };
      }
      const signed = await sign(template, content);
      const state = await compare(current, signed);
      const written =
        state === 'new' ||
        state === 'changed' ||
        ((state === 'edited' || state === 'foreign') && replace.includes(path));
      return { path, state, written, content: written ? signed : (current ?? signed) };
    }),
  );

  const kept = files.filter(
    ({ state, written }) => (state === 'foreign' || state === 'edited') && !written,
  );
  const existing = findDeployments(
    Object.fromEntries(kept.map(({ path, content }) => [path, content])),
  );
  const workflows: EnvironmentWorkflows = {};
  const secrets = new Map<string, SecretRequirement>();
  const require = (secret: SecretRequirement) =>
    secrets.set(`${secret.name}:${secret.environment}`, secret);

  for (const environment of ['pre', 'pro'] as const) {
    const generated = output.workflows[environment];
    if (!generated) continue;
    const path = `${WORKFLOWS_DIRECTORY}/${generated.file}`;
    if (!kept.some((file) => file.path === path)) {
      workflows[environment] = generated;
      for (const secret of output.secrets) {
        if (secret.environment === environment) require(secret);
      }
      continue;
    }
    const current = existing.find(({ file }) => file === generated.file);
    if (!current) continue;
    workflows[environment] = {
      file: current.file,
      input: current.input,
      accepts: current.accepts,
    };
    for (const name of current.secrets) {
      require(output.secrets.find((secret) => secret.name === name) ?? { name, environment: null });
    }
  }
  for (const secret of output.secrets) if (secret.environment === null) require(secret);

  return {
    obstacles: template.obstacles(repository),
    files,
    secrets: [...secrets.values()],
    workflows,
  };
}

export async function outdatedFiles(template: Template, files: Record<string, string>) {
  const marks = await Promise.all(
    Object.entries(files).map(async ([path, content]) => ({ path, mark: await readMark(content) })),
  );
  return marks
    .filter(
      (entry): entry is { path: string; mark: Mark } =>
        entry.mark?.template === template.id && entry.mark.version < template.version,
    )
    .map(({ path }) => path);
}

async function compare(current: string | undefined, signed: string): Promise<FileState> {
  if (current === undefined) return 'new';
  if (current.replaceAll('\r\n', '\n') === signed) return 'unchanged';
  const mark = await readMark(current);
  if (!mark) return 'foreign';
  return mark.edited ? 'edited' : 'changed';
}
