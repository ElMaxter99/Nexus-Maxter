import type { z } from 'zod';
import type { environmentNames, targets } from '../db/schema';

export type EnvironmentName = (typeof environmentNames)[number];

export type RepositorySnapshot = {
  fullName: string;
  private: boolean;
  defaultBranch: string;
  files: Record<string, string>;
};

export type DeploymentWorkflow = { file: string; input: string; accepts: 'ref' | 'tag' };
export type EnvironmentWorkflows = Partial<Record<EnvironmentName, DeploymentWorkflow>>;

export type TemplateFile = {
  path: string;
  content: string;
  ownership: 'managed' | 'starter';
};

export type SecretRequirement = { name: string; environment: EnvironmentName | null };

export type Obstacle =
  | { code: 'missingFile'; path: string }
  | { code: 'invalidFile'; path: string }
  | { code: 'publicRepository' }
  | { code: 'privatePackage' }
  | { code: 'repositoryMismatch' };

export type TemplateOutput = {
  files: TemplateFile[];
  secrets: SecretRequirement[];
  workflows: EnvironmentWorkflows;
};

export type TemplateDefinition<Schema extends z.ZodType> = {
  id: string;
  version: number;
  target: (typeof targets)[number];
  reads: string[];
  settings: Schema;
  obstacles: (repository: RepositorySnapshot) => Obstacle[];
  build: (settings: z.output<Schema>, repository: RepositorySnapshot) => TemplateOutput;
};

export type Template = Omit<TemplateDefinition<z.ZodType>, 'settings' | 'build'> & {
  accepts: (settings: unknown) => boolean;
  build: (settings: unknown, repository: RepositorySnapshot) => TemplateOutput;
};

export function defineTemplate<Schema extends z.ZodType>({
  settings,
  build,
  ...template
}: TemplateDefinition<Schema>): Template {
  return {
    ...template,
    accepts: (values) => settings.safeParse(values).success,
    build: (values, repository) => build(settings.parse(values), repository),
  };
}

export const missingFiles = ({ files }: RepositorySnapshot, paths: string[]): Obstacle[] =>
  paths
    .filter((path) => files[path] === undefined)
    .map((path) => ({ code: 'missingFile', path }) as const);
