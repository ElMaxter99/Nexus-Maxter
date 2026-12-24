import { EnvironmentForm, newEnvironments, templateSettings } from './environment-form';
import type { Inspection, RepositoryDetails } from './setup';

const details: RepositoryDetails = {
  name: 'acme/Tienda.API',
  private: true,
  defaultBranch: 'main',
  branches: ['main', 'develop'],
};
const deploy = { file: 'deploy.yml', input: 'ref', accepts: 'tag' as const };
const inspection: Inspection = {
  defaultBranch: 'main',
  private: true,
  obstacles: [],
  files: [],
  scripts: ['build', 'build:pre'],
  workflows: [],
  savedSecrets: [],
  environments: { pro: deploy },
};
const create = (name: 'pre' | 'pro') => new EnvironmentForm(name, details, inspection);

describe('environments of a new component', () => {
  it('proposes values from the repository', () => {
    const pre = create('pre');
    const pro = create('pro');
    expect(pre.branch()).toBe('develop');
    expect(pre.directory()).toBe('apps/tienda-api/pre');
    expect(pre.script()).toBe('build:pre');
    expect(pro.branch()).toBe('main');
    expect(pro.workflow()).toBe('deploy.yml');
  });

  it.each([
    ['', undefined],
    ['https://tienda.example.com/api', undefined],
    ['http://tienda.example.com', 'Dirección no válida'],
    ['tienda', 'Dirección no válida'],
  ])('checks the address "%s"', (url, error) => {
    const form = create('pro');
    form.url.set(url);
    expect(form.urlError()).toBe(error);
  });

  it.each(['../secreto', '/etc', 'con espacio', ''])('rejects the folder "%s"', (directory) => {
    const form = create('pro');
    form.directory.set(directory);
    expect(form.directoryError()).toBe('Carpeta no válida');
  });

  it('writes the settings each template expects', () => {
    const forms = [create('pre'), create('pro')];
    expect(templateSettings('server', forms, false)).toEqual({
      environments: {
        pre: { branch: 'develop', directory: 'apps/tienda-api/pre' },
        pro: { directory: 'apps/tienda-api/prod' },
      },
    });
    expect(templateSettings('mobile', forms, true)).toEqual({
      ios: true,
      environments: { pre: { script: 'build:pre' }, pro: { script: 'build' } },
    });
  });

  it('leaves out environments without a workflow', () => {
    const pro = create('pro');
    pro.requiresApproval.set(false);
    expect(newEnvironments([create('pre'), pro], { pro: deploy })).toEqual([
      {
        name: 'pro',
        branch: 'main',
        workflow: 'deploy.yml',
        workflowInput: 'ref',
        workflowAccepts: 'tag',
        requiresApproval: false,
      },
    ]);
  });
});
