import type { Target } from '../ui/target-icon';
import {
  type ComponentDetails,
  type FailingProvider,
  hasFailedCheck,
  providerNames,
} from './project-details';

export type FailedCheck = {
  id: string;
  name: string;
  target: Target;
  provider: FailingProvider | null;
  reason: string;
};

type Cause = Pick<FailedCheck, 'target' | 'provider' | 'reason'>;

export type FailureGroup = {
  text: string;
  detail: string;
  ids: string[];
  /** Where to look into it, when trying again would not be enough. */
  open: string | null;
};

const services: Record<FailingProvider, string> = {
  github: 'GitHub',
  vercel: 'Vercel',
  render: 'Render',
  npm: 'npm',
};

export const serviceOf = ({ provider, target }: Cause) =>
  provider ? services[provider] : providerNames[target];

/** Failures that go away by themselves, and those from before Nexus knew who failed. */
const passes = ({ provider, reason }: Cause) =>
  provider === null || reason === 'unreachable' || reason === 'quota';

export function failedCheck(component: ComponentDetails): FailedCheck | null {
  const failed = component.environments.find(({ checkFailure }) => checkFailure);
  if (!failed?.checkFailure) return null;
  const { id, name, target } = component;
  return {
    id,
    name,
    target,
    provider: failed.failingProvider ?? null,
    reason: failed.checkFailure,
  };
}

export const failedChecks = (components: ComponentDetails[]) =>
  components.filter(hasFailedCheck).flatMap((component) => failedCheck(component) ?? []);

export function causeText(check: Cause, repository = 'al repositorio') {
  const service = serviceOf(check);
  if (check.provider !== null) {
    switch (check.reason) {
      case 'permissions':
      case 'missing':
        return check.provider === 'github'
          ? `Sin acceso ${repository} en GitHub`
          : `Sin acceso en ${service}`;
      case 'repository':
        return 'Sin repositorio de GitHub en npm';
      case 'credentials':
        return `${service} no acepta el acceso`;
      case 'authorizationExpired':
        return `La conexión con ${service} ha caducado`;
      case 'integrationNotConfigured':
        return `Sin conexión con ${service}`;
      case 'notFound':
        return check.provider === 'npm' ? 'No está en npm' : `Sin conexión con ${service}`;
      case 'quota':
        return `${service} ha llegado al límite de consultas`;
    }
  }
  return `${service} no responde`;
}

export function groupFailures(checks: FailedCheck[]): FailureGroup[] {
  const passing = checks.filter(passes);
  const limited = passing.filter(({ provider, reason }) => provider && reason === 'quota');
  const silent = passing.filter((check) => !limited.includes(check));
  const lasting = checks.filter((check) => !passes(check));
  const causes = new Set(lasting.map((check) => causeText(check)));
  return [
    ...together(silent, 'no responde', 'no responden'),
    ...together(limited, 'ha llegado al límite de consultas', 'han llegado al límite de consultas'),
    ...[...causes].flatMap((cause) => {
      const group = lasting.filter((check) => causeText(check) === cause);
      const [first] = group;
      if (!first) return [];
      const one = group.length === 1;
      return {
        text: one ? first.name : `${group.length} componentes`,
        detail: causeText(first, one ? 'a su repositorio' : 'a sus repositorios'),
        ids: group.map(({ id }) => id),
        open: one ? first.id : null,
      };
    }),
  ];
}

function together(checks: FailedCheck[], one: string, many: string): FailureGroup[] {
  const names = [...new Set(checks.map(serviceOf))];
  if (!names.length) return [];
  const text = `${names.join(' y ')} ${names.length > 1 ? many : one}`;
  return [{ text, detail: '', ids: checks.map(({ id }) => id), open: null }];
}
