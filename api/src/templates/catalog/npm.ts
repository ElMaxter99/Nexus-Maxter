import { z } from 'zod';
import { defineTemplate, missingFiles, type Obstacle } from '../template';
import {
  checkout,
  checksWorkflow,
  expression,
  installDependencies,
  type Job,
  manualRun,
  NODE_VERSION,
  type Step,
  taggedCommit,
  workflowFile,
} from '../workflow';

const manifest = z.object({
  private: z.boolean().optional(),
  repository: z.union([z.string(), z.object({ url: z.string() })]).optional(),
});

export const PUBLISH_WORKFLOW = 'publish.yml';
const STAGE_STEP = 'Enviar a npm';
const PUBLISH_STEP = 'Publicar en npm';
export const PUBLISH_STEPS = [STAGE_STEP, PUBLISH_STEP];

/** Nexus saves it only while the first version of a package goes out: the rest identify by OIDC. */
export const STAGE_KEY = 'NPM_STAGE_TOKEN';
const stageKey = expression(`secrets.${STAGE_KEY}`);
const directCommand = expression(`secrets.${STAGE_KEY} && 'npm stage publish' || 'npm publish'`);

export const publishesDirectly = (workflow = '') =>
  workflow.includes('npm publish') &&
  (workflow.includes(directCommand) || !workflow.includes('npm stage publish'));

export const publishesNewPackages = (workflow: string) => workflow.includes(stageKey);

export const npmTemplate = defineTemplate({
  id: 'npm',
  version: 3,
  target: 'npm',
  reads: ['package.json', 'package-lock.json'],
  settings: z.object({ approval: z.boolean().default(true) }),
  obstacles(repository) {
    const content = repository.files['package.json'];
    return [
      ...missingFiles(repository, ['package.json', 'package-lock.json']),
      ...(content === undefined ? [] : packageObstacles(content, repository.fullName)),
    ];
  },
  build: ({ approval }, repository) => ({
    files: [
      checksWorkflow(repository),
      workflowFile(PUBLISH_WORKFLOW, {
        name: 'Publicar en npm',
        on: manualRun('tag'),
        permissions: {},
        concurrency: { group: 'publish', 'cancel-in-progress': false },
        jobs: {
          build: buildJob,
          publish: publishJob(approval),
        },
      }),
    ],
    secrets: [],
    workflows: { pro: { file: PUBLISH_WORKFLOW, input: 'tag', accepts: 'tag' } },
  }),
});

const PACKAGE = 'package.tgz';

const setupNode: Step = {
  name: 'Preparar Node',
  uses: 'actions/setup-node@v7',
  with: {
    'node-version': NODE_VERSION,
    'registry-url': 'https://registry.npmjs.org',
    'package-manager-cache': false,
  },
};

const checkVersion = `version=$(node -p "require('./package.json').version")
if [ "\${TAG#v}" != "$version" ]; then
  echo "::error::El tag $TAG no coincide con la versión $version de package.json"
  exit 1
fi
`;

const pack = `npm run prepublishOnly --if-present
mv "$(npm pack --silent | tail -n 1)" ${PACKAGE}
`;

const buildJob: Job = {
  name: 'Preparar paquete',
  'runs-on': 'ubuntu-latest',
  'timeout-minutes': 20,
  permissions: { contents: 'read' },
  steps: [
    checkout(taggedCommit),
    setupNode,
    installDependencies,
    { name: 'Comprobar versión', env: { TAG: expression('inputs.tag') }, run: checkVersion },
    { name: 'Pruebas', run: 'npm test --if-present' },
    { name: 'Compilar', run: 'npm run build --if-present' },
    { name: 'Empaquetar', run: pack },
    {
      name: 'Guardar paquete',
      uses: 'actions/upload-artifact@v7',
      with: { name: 'package', path: PACKAGE, 'if-no-files-found': 'error' },
    },
  ],
};

/** Only this job can identify itself to npm, so it never runs code from the repository. */
const publishJob = (approval: boolean): Job => {
  const name = approval ? STAGE_STEP : PUBLISH_STEP;
  return {
    name,
    needs: 'build',
    'runs-on': 'ubuntu-latest',
    'timeout-minutes': 10,
    permissions: { 'id-token': 'write' },
    steps: [
      setupNode,
      { name: 'Preparar npm', run: 'npm install --global npm@^11.15.0' },
      {
        name: 'Recoger paquete',
        uses: 'actions/download-artifact@v8',
        with: { name: 'package' },
      },
      {
        name,
        env: {
          TAG: expression('inputs.tag'),
          NODE_AUTH_TOKEN: stageKey,
          ...(!approval && { COMMAND: directCommand }),
        },
        run: publish(approval ? 'npm stage publish' : '$COMMAND'),
      },
    ],
  };
};

const publish = (command: string) => `case "$TAG" in
  *-*) ${command} ./${PACKAGE} --ignore-scripts --access public --tag next ;;
  *) ${command} ./${PACKAGE} --ignore-scripts --access public ;;
esac
`;

function packageObstacles(content: string, fullName: string): Obstacle[] {
  const parsed = manifest.safeParse(parseJson(content));
  if (!parsed.success) return [{ code: 'invalidFile', path: 'package.json' }];
  const { private: isPrivate, repository } = parsed.data;
  const url = typeof repository === 'string' ? repository : repository?.url;
  return [
    ...(isPrivate ? [{ code: 'privatePackage' } as const] : []),
    ...(repositoryName(url) === fullName ? [] : [{ code: 'repositoryMismatch' } as const]),
  ];
}

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

const repositoryName = (url = '') =>
  /(?:^|github:|github\.com[/:])([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)?.[1];
