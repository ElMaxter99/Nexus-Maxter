import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { findTemplate, templates } from '../../src/templates';
import { findDeployments, matchEnvironments } from '../../src/templates/existing';
import { readMark, sign } from '../../src/templates/mark';
import { installedVersion, propose } from '../../src/templates/proposal';
import type { RepositorySnapshot, Template } from '../../src/templates/template';
import { currentPre, currentPro, currentRelease, samples } from './samples';

const CI = '.github/workflows/ci.yml';
const PRE = '.github/workflows/deploy-pre.yml';
const PRO = '.github/workflows/deploy-prod.yml';
const COMPOSE = 'docker-compose.deploy.yml';

function template(id: string): Template {
  const found = findTemplate(id);
  if (!found) throw new Error(`Unknown template ${id}`);
  return found;
}

const server = template('server');
const withFiles = (repository: RepositorySnapshot, files: Record<string, string>) => ({
  ...repository,
  files: { ...repository.files, ...files },
});

async function proposeServer(files: Record<string, string> = {}, replace: string[] = []) {
  const { repository, settings } = samples.server;
  return propose(server, settings, withFiles(repository, files), replace);
}

const states = ({ files }: Awaited<ReturnType<typeof propose>>) =>
  Object.fromEntries(files.map(({ path, state, written }) => [path, { state, written }]));

async function generatedServer() {
  const { files } = await proposeServer();
  return Object.fromEntries(files.map(({ path, content }) => [path, content]));
}

describe('templates', () => {
  it('have unique ids and a sample each', () => {
    const ids = templates.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(samples).sort()).toEqual([...ids].sort());
  });

  it.each(templates)('$id points every environment to a workflow it generates', async (item) => {
    const { repository, settings } = samples[item.id as keyof typeof samples];
    const { files, workflows } = await propose(item, settings, repository);

    for (const { file, input } of Object.values(workflows)) {
      const content = files.find(({ path }) => path.endsWith(`/${file}`))?.content ?? '';
      expect(parse(content).on.workflow_dispatch.inputs[input].required).toBe(true);
    }
  });

  it.each(['server', 'mobile'])('%s deploys to PRO only when Nexus asks', async (id) => {
    const { repository, settings } = samples[id as 'server' | 'mobile'];
    const { files } = await propose(template(id), settings, repository);
    const content = files.find(({ path }) => path === PRO)?.content ?? '';

    expect(Object.keys(parse(content).on)).toEqual(['workflow_dispatch']);
  });

  it.each([
    ['a branch', { environments: { pre: { branch: `\${{ secrets.TOKEN }}` } } }],
    ['a branch pattern', { environments: { pre: { branch: '**' } } }],
    [
      'an address',
      { environments: { pro: { url: `https://x.example.com/?a=\${{ github.token }}` } } },
    ],
    ['a directory', { environments: { pro: { directory: 'apps/../../etc' } } }],
    ['no environments', { environments: {} }],
  ])('rejects %s that could change the workflow', (_, settings) => {
    expect(() => server.build(settings, samples.server.repository)).toThrow();
  });

  it('explains what a repository is missing', () => {
    const { repository } = samples.server;
    expect(server.obstacles({ ...repository, private: false, files: {} })).toEqual([
      { code: 'publicRepository' },
      { code: 'missingFile', path: 'Dockerfile' },
    ]);
  });

  it('builds the image as the check when there is no package.json', async () => {
    const { settings, repository } = samples.server;
    const { files, obstacles } = await propose(server, settings, {
      ...repository,
      files: { Dockerfile: 'FROM scratch' },
    });

    expect(obstacles).toEqual([]);
    expect(files.find(({ path }) => path === CI)?.content).toContain('docker build .');
  });

  it('leaves iOS out when the app has no iOS project', async () => {
    const { settings, repository } = samples.mobile;
    const { 'ios/App/App/Info.plist': _, ...files } = repository.files;
    const proposal = await propose(template('mobile'), settings, { ...repository, files });
    const content = proposal.files.find(({ path }) => path === PRO)?.content ?? '';

    expect(Object.keys(parse(content).jobs)).toEqual(['android', 'release']);
  });

  it.each([
    [{ private: true, repository: 'github:Ejemplo/precios' }, [{ code: 'privatePackage' }]],
    [{ repository: 'https://github.com/otra/precios' }, [{ code: 'repositoryMismatch' }]],
    [{ repository: 'Ejemplo/precios' }, []],
  ])('checks that npm will accept the package %j', (manifest, expected) => {
    const { repository } = samples.npm;
    const files = { ...repository.files, 'package.json': JSON.stringify(manifest) };
    expect(template('npm').obstacles({ ...repository, files })).toEqual(expected);
  });
});

describe('npm publication', () => {
  it('never runs code from the repository in the job that npm trusts', async () => {
    const { settings, repository } = samples.npm;
    const { files } = await propose(template('npm'), settings, repository);
    const content = files.find(({ path }) => path.endsWith('publish.yml'))?.content ?? '';
    const { build, publish } = parse(content).jobs;

    expect(build.permissions).toEqual({ contents: 'read' });
    expect(publish.permissions).toEqual({ 'id-token': 'write' });
    expect(publish.needs).toBe('build');
    expect(JSON.stringify(publish.steps)).not.toMatch(/checkout|npm ci|npm run|npm test/);
  });
});

describe('proposal', () => {
  it('creates everything in an empty repository', async () => {
    const proposal = await proposeServer();

    expect(Object.values(states(proposal))).toEqual(Array(4).fill({ state: 'new', written: true }));
  });

  it('changes nothing when it runs twice', async () => {
    const current = await generatedServer();
    const crlf = { [CI]: current[CI]?.replaceAll('\n', '\r\n') ?? '' };

    for (const files of [current, { ...current, ...crlf }]) {
      expect(Object.values(states(await proposeServer(files)))).toEqual(
        Array(4).fill({ state: 'unchanged', written: false }),
      );
    }
  });

  it('updates its own files but asks before touching edited ones', async () => {
    const current = await generatedServer();
    const older = await sign({ id: 'server', version: 0 }, 'name: CI\n');
    const files = { ...current, [CI]: older, [PRE]: `${current[PRE]}# mío\n` };

    const proposal = await proposeServer(files);
    expect(states(proposal)).toMatchObject({
      [CI]: { state: 'changed', written: true },
      [PRE]: { state: 'edited', written: false },
      [PRO]: { state: 'unchanged', written: false },
    });
    expect(proposal.workflows.pre).toEqual({
      file: 'deploy-pre.yml',
      input: 'ref',
      accepts: 'ref',
    });
    expect(states(await proposeServer(files, [PRE]))[PRE]).toEqual({
      state: 'edited',
      written: true,
    });
    expect(await installedVersion(server, files)).toBe(0);
    expect(await installedVersion(server, current)).toBe(server.version);
    expect(await installedVersion(server, { [CI]: 'on: push' })).toBeNull();
  });

  it('trusts an edited workflow only while it can still be launched', async () => {
    const { settings, repository } = samples.mobile;
    const generated = await propose(template('mobile'), settings, repository);
    const current = generated.files.find(({ path }) => path === PRO)?.content ?? '';
    const withRelease = (content: string) =>
      propose(template('mobile'), settings, {
        ...repository,
        files: { ...repository.files, [PRO]: content },
      });

    const edited = await withRelease(`${current}# mío\n`);
    expect(states(edited)[PRO]).toEqual({ state: 'edited', written: false });
    expect(edited.workflows).toEqual(generated.workflows);
    expect(edited.secrets).toEqual(generated.secrets);

    const broken = await withRelease(current.replace('workflow_dispatch:', 'workflow_call:'));
    expect(states(broken)[PRO]).toEqual({ state: 'edited', written: false });
    expect(broken.workflows).toEqual({ pre: generated.workflows.pre });
  });

  it('never overwrites the compose file', async () => {
    const proposal = await proposeServer({ [COMPOSE]: 'services: {}\n' }, [COMPOSE]);
    expect(states(proposal)[COMPOSE]).toEqual({ state: 'unchanged', written: false });
  });

  it('keeps workflows written by hand and deploys with them', async () => {
    const proposal = await proposeServer({ [PRE]: currentPre, [PRO]: currentPro });

    expect(states(proposal)).toMatchObject({
      [PRE]: { state: 'foreign', written: false },
      [PRO]: { state: 'foreign', written: false },
    });
    expect(proposal.files.find(({ path }) => path === PRE)?.content).toBe(currentPre);
    expect(proposal.workflows).toEqual({
      pre: { file: 'deploy-pre.yml', input: 'ref', accepts: 'ref' },
      pro: { file: 'deploy-prod.yml', input: 'tag', accepts: 'tag' },
    });
    expect(proposal.secrets).toEqual([{ name: 'REGISTRY_TOKEN', environment: null }]);
  });

  it('leaves an environment without workflow when the kept one cannot be launched', async () => {
    const proposal = await proposeServer({ [PRO]: 'on: push\n' });

    expect(proposal.workflows).toEqual({
      pre: { file: 'deploy-pre.yml', input: 'ref', accepts: 'ref' },
    });
  });

  it('asks for the signing secrets of the mobile app', async () => {
    const { settings, repository } = samples.mobile;
    const { secrets } = await propose(template('mobile'), settings, repository);

    expect(secrets).toHaveLength(4);
    expect(secrets).toContainEqual({ name: 'ANDROID_KEYSTORE', environment: 'pro' });
  });
});

describe('existing workflows', () => {
  it('finds the ones Nexus can launch', () => {
    const found = findDeployments({
      [PRE]: currentPre,
      [PRO]: currentPro,
      '.github/workflows/release.yml': currentRelease,
      '.github/workflows/broken.yml': 'on: [',
      '.github/workflows/README.md': currentPro,
      'deploy-prod.yml': currentPro,
    });

    expect(found.map(({ file, environment }) => [file, environment])).toEqual([
      ['deploy-pre.yml', 'pre'],
      ['deploy-prod.yml', 'pro'],
    ]);
    expect(matchEnvironments(found)).toEqual({
      pre: { file: 'deploy-pre.yml', input: 'ref', accepts: 'ref' },
      pro: { file: 'deploy-prod.yml', input: 'tag', accepts: 'tag' },
    });
  });

  it('skips a workflow that needs something Nexus does not know', () => {
    const extra = currentPro.replace(
      '      tag:',
      '      region:\n        required: true\n      tag:',
    );
    expect(findDeployments({ [PRO]: extra })).toEqual([]);
  });

  it('does not guess between two candidates', () => {
    const found = findDeployments({
      [PRO]: currentPro,
      '.github/workflows/production.yml': currentPro,
    });
    expect(found).toHaveLength(2);
    expect(matchEnvironments(found)).toEqual({});
  });
});

describe('mark', () => {
  it('tells template, version and manual edits', async () => {
    const signed = await sign({ id: 'server', version: 3 }, 'name: CI\n');

    expect(await readMark(signed)).toEqual({ template: 'server', version: 3, edited: false });
    expect(await readMark(`${signed}#\n`)).toMatchObject({ edited: true });
    expect(await readMark('name: CI\n')).toBeNull();
  });
});
