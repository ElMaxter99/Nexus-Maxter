import { spawnSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { OFFICIAL_REPOSITORY } from '../../src/nexus/access';
import { SetupError } from './terminal';

const ENVIRONMENT = 'production';
const BRANCH = 'master';
const WORKFLOW = 'deploy.yml';

export const DEPLOYMENT_SECRETS = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'] as const;

type Deployment = {
  id: number;
  html_url: string;
  status: string;
  conclusion: string | null;
  head_branch: string;
  head_sha: string;
};

export type DeploymentProgress = { url: string; completed: number; total: number };

function run(args: string[], input?: string) {
  return spawnSync('gh', args, { encoding: 'utf8', input: input ?? '' });
}

function gh(args: string[], input?: string): string {
  const { status, stdout, stderr } = run(args, input);
  if (status !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')}\n${stderr || stdout}`);
  return stdout;
}

const read = (path: string) => JSON.parse(gh(['api', path]));

/** Tells a missing resource apart from any other failure. */
function readIfExists(path: string) {
  const { status, stdout, stderr } = run(['api', path]);
  if (status === 0) return JSON.parse(stdout);
  if (stderr.includes('HTTP 404')) return undefined;
  throw new Error(`gh api ${path}\n${stderr || stdout}`);
}

export const isInstalled = () => run(['--version']).status === 0;
export const isLoggedIn = () => run(['auth', 'token']).status === 0;

export function logIn() {
  const args = ['auth', 'login', '--hostname', 'github.com', '--web', '--git-protocol', 'https'];
  if (spawnSync('gh', args, { stdio: 'inherit' }).status !== 0) {
    throw new SetupError('No se ha podido entrar en GitHub.');
  }
}

export function readRepository(): string {
  const { stdout } = spawnSync('git', ['remote', 'get-url', 'origin'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  });
  const repository = stdout?.trim().match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/)?.[1];
  if (!repository) throw new SetupError('Esta carpeta no viene de un repositorio de GitHub.');
  return repository;
}

export class Repository {
  constructor(readonly name: string) {}

  private get api() {
    return `repos/${this.name}`;
  }

  private get environment() {
    return `${this.api}/environments/${ENVIRONMENT}`;
  }

  isAdministrator(): boolean {
    return read(this.api).permissions?.admin === true;
  }

  isEnvironmentLimited(): boolean {
    const policy = readIfExists(this.environment)?.deployment_branch_policy;
    if (!policy?.custom_branch_policies) return false;
    const { branch_policies } = read(`${this.environment}/deployment-branch-policies`);
    return branch_policies.length === 1 && branch_policies[0].name === BRANCH;
  }

  limitEnvironment() {
    const policy = readIfExists(this.environment)?.deployment_branch_policy;
    if (!policy?.custom_branch_policies) {
      const settings = {
        deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      };
      gh(['api', '--method', 'PUT', this.environment, '--input', '-'], JSON.stringify(settings));
    }
    const policies = `${this.environment}/deployment-branch-policies`;
    const branches: { name: string }[] = read(policies).branch_policies;
    if (branches.length === 0) gh(['api', '--method', 'POST', policies, '-f', `name=${BRANCH}`]);
    if (!this.isEnvironmentLimited()) {
      throw new SetupError(
        `El entorno ${ENVIRONMENT} admite otras ramas. Deja solo ${BRANCH} en https://github.com/${this.name}/settings/environments y repite el comando.`,
      );
    }
  }

  listSecrets(): string[] {
    const answer = readIfExists(`${this.environment}/secrets`);
    return (answer?.secrets ?? []).map(({ name }: { name: string }) => name);
  }

  saveSecret(name: (typeof DEPLOYMENT_SECRETS)[number], value: string) {
    gh(['secret', 'set', name, '--env', ENVIRONMENT, '--repo', this.name], value);
  }

  readAddress(): string | undefined {
    return readIfExists(`${this.api}/actions/variables/NEXUS_URL`)?.value;
  }

  saveAddress(address: string) {
    gh(['variable', 'set', 'NEXUS_URL', '--repo', this.name, '--body', address]);
  }

  /** A copy installs what the official repository has published, not its own branch. */
  private publishedVersion(): string | undefined {
    if (this.name.toLowerCase() === OFFICIAL_REPOSITORY.toLowerCase()) return undefined;
    return readIfExists(`repos/${OFFICIAL_REPOSITORY}/releases/latest`)?.tag_name;
  }

  hasPassedChecks(): boolean {
    if (this.publishedVersion()) return true;
    const query = `head_sha=${this.lastCommit()}&branch=${BRANCH}&event=push&status=success`;
    return read(`${this.api}/actions/workflows/ci.yml/runs?${query}`).total_count > 0;
  }

  private lastCommit(): string {
    return read(`${this.api}/commits/${BRANCH}`).sha;
  }

  hasFailedDeployment(): boolean {
    return this.lastDeployment()?.conclusion === 'failure';
  }

  async deploy(onProgress: (deployment: DeploymentProgress) => void) {
    const { id, html_url: url } = await this.startDeployment();
    const path = `${this.api}/actions/runs/${id}`;
    for (;;) {
      const { status, conclusion }: Deployment = read(path);
      if (status === 'completed' && conclusion === 'success') return;
      if (status === 'completed') {
        throw new SetupError(
          `El despliegue ha fallado. El motivo está en ${url}. Después, repite el comando.`,
        );
      }
      const steps: { status: string }[] = read(`${path}/jobs`).jobs[0]?.steps ?? [];
      const completed = steps.filter((step) => step.status === 'completed').length;
      onProgress({ url, completed, total: steps.length });
      await setTimeout(3000);
    }
  }

  /** A deployment left running by an interrupted setup is followed, not launched again. */
  private async startDeployment() {
    const last = this.lastDeployment();
    const unfinished = last && last.status !== 'completed';
    if (unfinished && last.head_branch === BRANCH && last.head_sha === this.lastCommit()) {
      return last;
    }
    const version = this.publishedVersion();
    const input = version ? ['--field', `version=${version}`] : [];
    gh(['workflow', 'run', WORKFLOW, '--ref', BRANCH, '--repo', this.name, ...input]);
    return this.waitForDeployment(last?.id);
  }

  private lastDeployment(): Deployment | undefined {
    const query = 'event=workflow_dispatch&per_page=1';
    return read(`${this.api}/actions/workflows/${WORKFLOW}/runs?${query}`).workflow_runs[0];
  }

  private async waitForDeployment(previous: number | undefined) {
    for (let attempt = 0; attempt < 15; attempt++) {
      await setTimeout(2000);
      const last = this.lastDeployment();
      if (last && last.id !== previous) return last;
    }
    throw new SetupError(
      `GitHub no ha empezado el despliegue. Míralo en https://github.com/${this.name}/actions.`,
    );
  }
}
