import { parse } from 'yaml';
import { z } from 'zod';
import type { DeploymentWorkflow, EnvironmentName, EnvironmentWorkflows } from './template';
import { WORKFLOWS_DIRECTORY } from './workflow';

export type ExistingWorkflow = DeploymentWorkflow & {
  name: string;
  environment: EnvironmentName | null;
  secrets: string[];
};

const definition = z.object({
  name: z.string().optional(),
  on: z.object({
    workflow_dispatch: z.object({
      inputs: z.record(
        z.string(),
        z
          .object({
            type: z.string().optional(),
            required: z.boolean().optional(),
            default: z.unknown().optional(),
          })
          .nullable(),
      ),
    }),
  }),
});

const inputKinds = {
  tag: ['tag', 'version', 'release'],
  ref: ['ref', 'branch', 'commit', 'sha'],
} as const;

const environmentWords: Record<EnvironmentName, RegExp> = {
  pre: /(^|[^a-z])(pre|preprod|preproduction|staging|stage|test)([^a-z]|$)/,
  pro: /(^|[^a-z])(pro|prod|production|produccion|producción)([^a-z]|$)/,
};

export function findDeployments(files: Record<string, string>): ExistingWorkflow[] {
  return Object.entries(files).flatMap(([path, content]) => {
    const file = workflowName(path);
    return (file && readDeployment(file, content)) || [];
  });
}

export function matchEnvironments(workflows: ExistingWorkflow[]): EnvironmentWorkflows {
  const matches: EnvironmentWorkflows = {};
  for (const environment of ['pre', 'pro'] as const) {
    const [match, ...others] = workflows.filter((workflow) => workflow.environment === environment);
    if (!match || others.length > 0) continue;
    matches[environment] = { file: match.file, input: match.input, accepts: match.accepts };
  }
  return matches;
}

function workflowName(path: string) {
  const file = path.startsWith(`${WORKFLOWS_DIRECTORY}/`)
    ? path.slice(WORKFLOWS_DIRECTORY.length + 1)
    : '';
  return /^[^/]+\.ya?ml$/.test(file) ? file : null;
}

function readDeployment(file: string, content: string): ExistingWorkflow | null {
  if (!content.includes('workflow_dispatch')) return null;
  const result = definition.safeParse(parseYaml(content));
  if (!result.success) return null;
  const { name = file, on } = result.data;
  const inputs = Object.entries(on.workflow_dispatch.inputs);

  const versions = inputs.flatMap(([input, options]) => {
    const accepts = versionKind(input);
    const isText = !options?.type || options.type === 'string';
    return accepts && isText ? [{ input, accepts }] : [];
  });
  const [version, ...ambiguous] = versions;
  if (!version || ambiguous.length > 0) return null;

  const needsMore = inputs.some(
    ([input, options]) =>
      input !== version.input && options?.required && options.default === undefined,
  );
  if (needsMore) return null;

  return {
    file,
    name,
    ...version,
    environment: environmentOf(file) ?? environmentOf(name),
    secrets: usedSecrets(content),
  };
}

function parseYaml(content: string): unknown {
  try {
    return parse(content);
  } catch {
    return undefined;
  }
}

function versionKind(input: string): DeploymentWorkflow['accepts'] | null {
  const name = input.toLowerCase();
  if (inputKinds.tag.some((kind) => kind === name)) return 'tag';
  if (inputKinds.ref.some((kind) => kind === name)) return 'ref';
  return null;
}

function environmentOf(text: string): EnvironmentName | null {
  const lower = text.toLowerCase();
  const pre = environmentWords.pre.test(lower);
  const pro = environmentWords.pro.test(lower);
  if (pre === pro) return null;
  return pre ? 'pre' : 'pro';
}

function usedSecrets(content: string) {
  const names = Array.from(content.matchAll(/\bsecrets\.([A-Za-z_]\w*)/g), ([, name = '']) => name);
  return [...new Set(names)].filter((name) => name !== 'GITHUB_TOKEN').sort();
}
