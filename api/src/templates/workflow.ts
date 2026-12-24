import { stringify } from 'yaml';
import type { RepositorySnapshot, TemplateFile } from './template';

export const WORKFLOWS_DIRECTORY = '.github/workflows';

export type Step = {
  name: string;
  id?: string;
  if?: string;
  uses?: string;
  with?: Record<string, string | number | boolean>;
  env?: Record<string, string>;
  run?: string;
};

export type Job = {
  name: string;
  needs?: string | string[];
  if?: string;
  'runs-on': string | string[];
  'timeout-minutes': number;
  permissions?: Record<string, 'read' | 'write'>;
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  steps: Step[];
};

export type Workflow = {
  name: string;
  on: Record<string, unknown>;
  permissions: Record<string, 'read' | 'write'>;
  concurrency: { group: string; 'cancel-in-progress': boolean };
  env?: Record<string, string>;
  jobs: Record<string, Job>;
};

export const expression = (value: string) => `\${{ ${value} }}`;
export const secret = (name: string) => expression(`secrets.${name}`);

export const toYaml = (value: unknown) =>
  stringify(value, { lineWidth: 0, aliasDuplicateObjects: false });

export function workflowFile(file: string, workflow: Workflow): TemplateFile {
  return {
    path: `${WORKFLOWS_DIRECTORY}/${file}`,
    content: toYaml(workflow),
    ownership: 'managed',
  };
}

export const manualRun = (input: 'ref' | 'tag') => ({
  workflow_dispatch: {
    inputs: {
      [input]: {
        description: input === 'tag' ? 'Tag' : 'Rama, tag o commit',
        required: true,
        type: 'string',
      },
    },
  },
});

export const checkout = (ref?: string): Step => ({
  name: 'Descargar código',
  uses: 'actions/checkout@v7',
  with: { 'persist-credentials': false, ...(ref && { ref }) },
});

export const taggedCommit = `refs/tags/${expression('inputs.tag')}`;

export const NODE_VERSION = 24;

export const installDependencies: Step = { name: 'Instalar dependencias', run: 'npm ci' };

export const nodeSetup: Step[] = [
  {
    name: 'Preparar Node',
    uses: 'actions/setup-node@v7',
    with: { 'node-version': NODE_VERSION, cache: 'npm' },
  },
  installDependencies,
];

export function checksWorkflow({ defaultBranch, files }: RepositorySnapshot): TemplateFile {
  const check: Step[] = files['package.json']
    ? [
        ...nodeSetup,
        { name: 'Lint', run: 'npm run lint --if-present' },
        { name: 'Pruebas', run: 'npm test --if-present' },
        { name: 'Compilar', run: 'npm run build --if-present' },
      ]
    : [{ name: 'Compilar imagen', run: 'docker build .' }];
  return workflowFile('ci.yml', {
    name: 'CI',
    on: { pull_request: null, push: { branches: [defaultBranch] } },
    permissions: { contents: 'read' },
    concurrency: { group: `ci-${expression('github.ref')}`, 'cancel-in-progress': true },
    jobs: {
      check: {
        name: 'Comprobar',
        'runs-on': 'ubuntu-latest',
        'timeout-minutes': 20,
        steps: [checkout(), ...check],
      },
    },
  });
}
