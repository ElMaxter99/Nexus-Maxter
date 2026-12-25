import type { Target } from '../ui/target-icon';

export type EnvironmentName = 'pre' | 'pro';
export type TemplateTarget = 'server' | 'mobile' | 'npm';

export type Repository = { name: string; private: boolean; defaultBranch: string };
export type RepositoryDetails = Repository & { branches: string[] };

export type DeploymentWorkflow = { file: string; input: string; accepts: 'ref' | 'tag' };
export type EnvironmentWorkflows = Partial<Record<EnvironmentName, DeploymentWorkflow>>;
export type ExistingWorkflow = DeploymentWorkflow & { name: string; secrets: string[] };

export type Obstacle =
  | { code: 'missingFile' | 'invalidFile'; path: string }
  | { code: 'publicRepository' | 'privatePackage' | 'repositoryMismatch' };

export type Inspection = {
  defaultBranch: string;
  private: boolean;
  obstacles: Obstacle[];
  files: string[];
  scripts: string[];
  workflows: ExistingWorkflow[];
  savedSecrets: string[];
  environments: EnvironmentWorkflows;
};

export type SetupRequest = {
  repository: string;
  template: TemplateTarget;
  settings: object;
  replace: string[];
};

export type FileState = 'new' | 'changed' | 'unchanged' | 'edited' | 'foreign';
export type FileProposal = { path: string; state: FileState; written: boolean };
export type Secret = { name: string; environment: EnvironmentName | null; saved: boolean };

export type Preview = {
  obstacles: Obstacle[];
  files: FileProposal[];
  secrets: Secret[];
  environments: EnvironmentWorkflows;
};

export type PullRequest = { number: number; url: string; files: number };

export type NewEnvironment = {
  name: EnvironmentName;
  branch: string;
  workflow: string;
  workflowInput: string;
  workflowAccepts: 'ref' | 'tag';
  url?: string;
  requiresApproval: boolean;
};

export const targetNames: Record<Target, string> = {
  server: 'Servidor con Docker',
  vercel: 'Vercel',
  render: 'Render',
  mobile: 'App móvil con Capacitor',
  npm: 'Librería npm',
};

export const environmentNames = ['pre', 'pro'] as const;

export const fileName = (path: string) => path.split('/').at(-1) ?? path;
export const shortName = (repository: string) => repository.split('/')[1] ?? repository;
export const ownerOf = (repository: string) => repository.split('/')[0] ?? '';
export const repositoryDetail = (repository: Repository) =>
  `${ownerOf(repository.name)} · ${repository.private ? 'Privado' : 'Público'}`;

export function obstacleText(obstacle: Obstacle, defaultBranch: string) {
  switch (obstacle.code) {
    case 'missingFile':
      return `Falta ${obstacle.path} en ${defaultBranch}`;
    case 'invalidFile':
      return `${obstacle.path} no es válido`;
    case 'publicRepository':
      return 'El servidor solo admite repositorios privados';
    case 'privatePackage':
      return 'El paquete está marcado como privado';
    case 'repositoryMismatch':
      return 'package.json apunta a otro repositorio';
  }
}

export type Requirement = { label: string; met: boolean };

const requiredFiles: Record<TemplateTarget, string[]> = {
  server: ['Dockerfile', 'package-lock.json'],
  mobile: ['package.json', 'package-lock.json', 'android/gradlew'],
  npm: ['package.json', 'package-lock.json'],
};

export function requirements(
  target: TemplateTarget,
  { files, obstacles }: Pick<Inspection, 'obstacles'> & { files?: string[] },
): Requirement[] {
  const failing = (path: string) =>
    obstacles.some((obstacle) => 'path' in obstacle && obstacle.path === path);
  const paths = requiredFiles[target].filter(
    (path) => target !== 'server' || !files || files.includes(path) || failing(path),
  );
  const found = (code: Obstacle['code']) => obstacles.some((obstacle) => obstacle.code === code);
  return [
    ...(target === 'server'
      ? [{ label: 'Repositorio privado', met: !found('publicRepository') }]
      : []),
    ...paths.map((path) => ({ label: path, met: !failing(path) })),
  ];
}

export const acceptsText = ({ accepts }: DeploymentWorkflow) =>
  accepts === 'tag' ? 'Solo tags' : 'Rama, tag o commit';

/** The deployment workflows that were already there and the template would take over. */
export const takenOver = ({ files }: Preview) =>
  files
    .filter(({ path, state }) => state === 'foreign' && fileName(path) !== 'ci.yml')
    .map(({ path }) => path);
