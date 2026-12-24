import { z } from 'zod';
import { defineTemplate, missingFiles, type Obstacle } from '../template';
import {
  checkout,
  checksWorkflow,
  expression,
  installDependencies,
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

export const publishesDirectly = (workflow = '') =>
  workflow.includes('npm publish') && !workflow.includes('npm stage publish');

export const npmTemplate = defineTemplate({
  id: 'npm',
  version: 1,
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
          publish: {
            name: 'Publicar',
            'runs-on': 'ubuntu-latest',
            'timeout-minutes': 20,
            permissions: { contents: 'read', 'id-token': 'write' },
            steps: [
              checkout(taggedCommit),
              ...publishSetup,
              {
                name: 'Comprobar versión',
                env: { TAG: expression('inputs.tag') },
                run: checkVersion,
              },
              { name: 'Pruebas', run: 'npm test --if-present' },
              { name: 'Compilar', run: 'npm run build --if-present' },
              { name: 'Preparar npm', run: 'npm install --global npm@^11.15.0' },
              {
                name: approval ? STAGE_STEP : PUBLISH_STEP,
                run: publish(approval ? 'npm stage publish' : 'npm publish'),
              },
            ],
          },
        },
      }),
    ],
    secrets: [],
    workflows: { pro: { file: PUBLISH_WORKFLOW, input: 'tag', accepts: 'tag' } },
  }),
});

const publishSetup: Step[] = [
  {
    name: 'Preparar Node',
    uses: 'actions/setup-node@v7',
    with: {
      'node-version': NODE_VERSION,
      'registry-url': 'https://registry.npmjs.org',
      'package-manager-cache': false,
    },
  },
  installDependencies,
];

const checkVersion = `version=$(node -p "require('./package.json').version")
if [ "\${TAG#v}" != "$version" ]; then
  echo "::error::El tag $TAG no coincide con la versión $version de package.json"
  exit 1
fi
`;

const publish = (command: string) => `version=$(node -p "require('./package.json').version")
case "$version" in
  *-*) ${command} --access public --tag next ;;
  *) ${command} --access public ;;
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
