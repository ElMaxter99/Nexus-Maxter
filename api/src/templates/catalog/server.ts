import { z } from 'zod';
import { address, branch, homeDirectory, runnerLabel } from '../settings';
import { defineTemplate, type EnvironmentName, missingFiles } from '../template';
import {
  checkout,
  checksWorkflow,
  expression,
  manualRun,
  type Step,
  secret,
  taggedCommit,
  toYaml,
  type Workflow,
  workflowFile,
} from '../workflow';

const COMPOSE_FILE = 'docker-compose.deploy.yml';

const environment = z.object({
  url: address.optional(),
  directory: homeDirectory.optional(),
  runner: z.array(runnerLabel).min(1).optional(),
});

const settings = z.object({
  platform: z.enum(['linux/arm64', 'linux/amd64']).default('linux/arm64'),
  port: z.number().int().min(1).max(65_535).default(3000),
  environments: z
    .object({ pre: environment.extend({ branch }).optional(), pro: environment.optional() })
    .refine(({ pre, pro }) => pre || pro),
});

type Environment = z.output<typeof environment> & { branch?: string };

const conventions = {
  pre: { file: 'deploy-pre.yml', input: 'ref', label: 'pre' },
  pro: { file: 'deploy-prod.yml', input: 'tag', label: 'prod' },
} as const;

export const serverTemplate = defineTemplate({
  id: 'server',
  version: 1,
  target: 'server',
  reads: ['Dockerfile', COMPOSE_FILE, 'package.json', 'package-lock.json'],
  settings,
  obstacles: (repository) => [
    ...(repository.private ? [] : [{ code: 'publicRepository' } as const]),
    ...missingFiles(repository, [
      'Dockerfile',
      ...(repository.files['package.json'] ? ['package-lock.json'] : []),
    ]),
  ],
  build({ environments, platform, port }, repository) {
    const image = `ghcr.io/${repository.fullName.toLowerCase()}`;
    const project = projectName(repository.fullName);
    const configured = (['pre', 'pro'] as const).flatMap((name) => {
      const values: Environment | undefined = environments[name];
      return values ? [{ name, values }] : [];
    });
    return {
      files: [
        checksWorkflow(repository),
        ...configured.map(({ name, values }) =>
          workflowFile(
            conventions[name].file,
            deployWorkflow({ name, values, image, project, platform }),
          ),
        ),
        { path: COMPOSE_FILE, content: composeFile(port), ownership: 'starter' },
      ],
      secrets: [],
      workflows: Object.fromEntries(
        configured.map(({ name }) => {
          const { file, input } = conventions[name];
          return [name, { file, input, accepts: input }];
        }),
      ),
    };
  },
});

const projectName = (fullName: string) =>
  (fullName.split('/')[1] ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[_-]+/, '');

function deployWorkflow({
  name,
  values,
  image,
  project,
  platform,
}: {
  name: EnvironmentName;
  values: Environment;
  image: string;
  project: string;
  platform: string;
}): Workflow {
  const { input, label } = conventions[name];
  const version = expression('needs.build.outputs.sha');
  const login: Step = {
    name: 'Entrar en GHCR',
    uses: 'docker/login-action@v4',
    with: {
      registry: 'ghcr.io',
      username: expression('github.actor'),
      password: secret('GITHUB_TOKEN'),
    },
  };
  const missing = "steps.image.outputs.exists == 'false'";
  return {
    name: `Desplegar ${name.toUpperCase()}`,
    on: {
      ...(values.branch && { push: { branches: [values.branch] } }),
      ...manualRun(input),
    },
    permissions: { contents: 'read' },
    concurrency: { group: `deploy-${label}`, 'cancel-in-progress': false },
    env: { IMAGE: image },
    jobs: {
      build: {
        name: 'Imagen',
        'runs-on': 'ubuntu-latest',
        'timeout-minutes': 45,
        permissions: { contents: 'read', packages: 'write' },
        outputs: { sha: expression('steps.commit.outputs.sha') },
        steps: [
          checkout(input === 'tag' ? taggedCommit : expression('inputs.ref || github.sha')),
          {
            name: 'Identificar commit',
            id: 'commit',
            run: 'echo "sha=$(git rev-parse HEAD)" >> "$GITHUB_OUTPUT"',
          },
          login,
          {
            name: 'Buscar imagen',
            id: 'image',
            env: { SHA: expression('steps.commit.outputs.sha') },
            run: findImage,
          },
          ...(platform === 'linux/arm64'
            ? [
                {
                  name: 'Preparar ARM',
                  if: missing,
                  uses: 'docker/setup-qemu-action@v4',
                  with: { platforms: 'arm64' },
                },
              ]
            : []),
          { name: 'Preparar Docker', if: missing, uses: 'docker/setup-buildx-action@v4' },
          {
            name: 'Compilar y subir',
            if: missing,
            uses: 'docker/build-push-action@v7',
            with: {
              context: '.',
              platforms: platform,
              push: true,
              tags: `${expression('env.IMAGE')}:${expression('steps.commit.outputs.sha')}`,
              'cache-from': 'type=gha',
              'cache-to': 'type=gha,mode=max',
            },
          },
        ],
      },
      deploy: {
        name: 'Despliegue',
        needs: 'build',
        'runs-on': values.runner ?? ['self-hosted', 'pi', label],
        'timeout-minutes': 20,
        permissions: { contents: 'read', packages: 'read' },
        steps: [
          checkout(version),
          login,
          {
            name: 'Desplegar y comprobar',
            env: {
              VERSION: version,
              PROJECT: `${project}-${label}`,
              DIRECTORY: values.directory ?? `apps/${project}/${label}`,
              HEALTH_URL: values.url ?? '',
            },
            run: deploy,
          },
          { name: 'Borrar imágenes antiguas', run: removeOldImages },
        ],
      },
    },
  };
}

const findImage = `if docker buildx imagetools inspect "$IMAGE:$SHA" > /dev/null 2>&1; then
  echo "exists=true" >> "$GITHUB_OUTPUT"
else
  echo "exists=false" >> "$GITHUB_OUTPUT"
fi
`;

const deploy = `directory="$HOME/$DIRECTORY"
state="$directory/.nexus-version"
mkdir -p "$directory"
previous=$(cat "$state" 2> /dev/null || true)

start() {
  APP_IMAGE="$IMAGE:$1" docker compose \\
    --project-name "$PROJECT" \\
    --project-directory "$directory" \\
    --file ${COMPOSE_FILE} \\
    up --detach --wait --wait-timeout 180 --remove-orphans
}

responds() {
  [ -z "$HEALTH_URL" ] || curl --fail --silent --show-error --location --output /dev/null \\
    --max-time 10 --retry 20 --retry-delay 5 --retry-all-errors "$HEALTH_URL"
}

if start "$VERSION" && responds; then
  echo "$VERSION" > "$state"
  exit 0
fi

echo "::error::No se ha podido desplegar la versión nueva"
if [ -n "$previous" ]; then
  start "$previous"
  echo "::notice::Se ha recuperado la versión anterior"
fi
exit 1
`;

const removeOldImages = `docker image ls "$IMAGE" --format '{{.ID}}' | awk '!seen[$0]++' | tail -n +6 | while read -r image; do
  docker image rm "$image" || true
done
`;

const composeFile = (port: number) =>
  toYaml({
    services: {
      app: {
        image: `\${APP_IMAGE:?}`,
        restart: 'unless-stopped',
        env_file: [{ path: '.env', required: false }],
        ports: [`\${HOST_PORT:?Define HOST_PORT en el .env}:${port}`],
        logging: { driver: 'json-file', options: { 'max-size': '10m', 'max-file': '3' } },
      },
    },
  });
