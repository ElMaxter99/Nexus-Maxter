import { signal } from '@angular/core';
import {
  type EnvironmentName,
  environmentNames,
  type Inspection,
  type NewEnvironment,
  type RepositoryDetails,
  shortName,
  type TemplateTarget,
} from './setup';

const ADDRESS = /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~/-]*)?$/i;
const BRANCH = /^(?!.*(\.\.|\/\/))[A-Za-z0-9][A-Za-z0-9._/-]{0,198}(?<![/.])$/;
const DIRECTORY = /^(?!(.*\/)?\.\.(\/|$))[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

const preBranches = ['staging', 'develop', 'pre'];
const scriptChoices: Record<EnvironmentName, string[]> = {
  pre: ['build:pre', 'build:staging', 'build:test', 'build'],
  pro: ['build:pro', 'build:prod', 'build:web', 'build'],
};

export class EnvironmentForm {
  readonly included = signal(true);
  readonly url = signal('');
  readonly branch;
  readonly directory;
  readonly script;
  readonly workflow;
  readonly requiresApproval = signal(true);

  constructor(
    readonly name: EnvironmentName,
    details: RepositoryDetails,
    inspection: Inspection,
  ) {
    const project = shortName(details.name)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[_-]+/, '');
    const branches = name === 'pre' ? preBranches : [];
    this.branch = signal(firstOf(branches, details.branches) ?? details.defaultBranch);
    this.directory = signal(`apps/${project}/${name === 'pre' ? 'pre' : 'prod'}`);
    this.script = signal(
      firstOf(scriptChoices[name], inspection.scripts) ?? inspection.scripts[0] ?? 'build',
    );
    this.workflow = signal(inspection.environments[name]?.file ?? '');
  }

  urlError() {
    const url = this.url().trim();
    return url && !ADDRESS.test(url) ? 'Dirección no válida' : undefined;
  }

  branchError() {
    return BRANCH.test(this.branch().trim()) ? undefined : 'Rama no válida';
  }

  directoryError() {
    return DIRECTORY.test(this.directory().trim()) ? undefined : 'Carpeta no válida';
  }
}

const firstOf = (wanted: string[], available: string[]) =>
  wanted.find((name) => available.includes(name));

export function templateSettings(target: TemplateTarget, forms: EnvironmentForm[], ios: boolean) {
  const environments = Object.fromEntries(
    forms.map((form) => {
      if (target === 'mobile') return [form.name, { script: form.script() }];
      const url = form.url().trim();
      return [
        form.name,
        {
          ...(url && { url }),
          ...(form.name === 'pre' && { branch: form.branch().trim() }),
          directory: form.directory().trim(),
        },
      ];
    }),
  );
  return target === 'mobile' ? { ios, environments } : { environments };
}

/** Settings that are enough to know which files a template would touch. */
export const draftSettings = {
  environments: { pre: { branch: 'main' }, pro: {} },
};

export function newEnvironments(
  forms: EnvironmentForm[],
  workflows: Partial<
    Record<EnvironmentName, { file: string; input: string; accepts: 'ref' | 'tag' }>
  >,
): NewEnvironment[] {
  return environmentNames.flatMap((name) => {
    const form = forms.find((candidate) => candidate.name === name);
    const workflow = workflows[name];
    if (!form || !workflow) return [];
    const url = form.url().trim();
    return [
      {
        name,
        branch: form.branch().trim(),
        workflow: workflow.file,
        workflowInput: workflow.input,
        workflowAccepts: workflow.accepts,
        requiresApproval: form.requiresApproval(),
        ...(url && { url }),
      },
    ];
  });
}
