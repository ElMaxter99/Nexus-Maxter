import { computed, inject } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { problemText } from '../core/text';
import type { EnvironmentName, FullComponent } from '../projects/project-details';
import { createLoader } from '../ui/loader';
import {
  type Configuration,
  type ConfigurationVersion,
  configurationPath,
  environmentNames,
} from './configuration';

export type Outcome = { value: Configuration } | { failure: unknown };

/** The component and what each of its environments has configured. */
export function createConfigurationLoader(id: () => string) {
  const api = inject(Api);
  const loader = createLoader(async () => {
    const component = await api.get<FullComponent>(`/components/${id()}`);
    const environments = environmentNames.filter((name) =>
      component.environments.some((environment) => environment.name === name),
    );
    const outcomes = await Promise.all(
      environments.map(async (name) => [name, await readOutcome(api, id(), name)] as const),
    );
    return {
      component,
      environments,
      outcomes: Object.fromEntries(outcomes) as Partial<Record<EnvironmentName, Outcome>>,
    };
  });
  const back = computed(() => {
    const component = loader.value()?.component;
    return {
      path: `/components/${id()}`,
      label: component ? `${component.project.name} · ${component.name}` : 'Componente',
    };
  });
  return { ...loader, back };
}

async function readOutcome(api: Api, id: string, name: EnvironmentName): Promise<Outcome> {
  try {
    return { value: await api.get<Configuration>(configurationPath(id, name)) };
  } catch (failure) {
    if (failure instanceof ApiProblem && ['signedOut', 'offline'].includes(failure.code)) {
      throw failure;
    }
    return { failure };
  }
}

export async function readVersions(api: Api, id: string, name: EnvironmentName) {
  return api.get<ConfigurationVersion[]>(`${configurationPath(id, name)}/versions`);
}

export const configurationLabel = (component?: FullComponent) =>
  component ? `${component.name} · Configuración` : 'Configuración';

const unreadyReasons: Partial<Record<string, string>> = {
  registry: 'Falta registry.yaml en nexus-config',
  public: 'nexus-config tiene que ser privado',
  environment: 'Falta este componente en registry.yaml',
};

export function configurationProblem(error: unknown) {
  if (error instanceof ApiProblem && error.code === 'repositoryNotReady') {
    return unreadyReasons[error.details.reason ?? ''] ?? 'No se ha podido cargar';
  }
  const text = problemText(error, 'GitHub');
  return text === 'Algo ha fallado' ? 'No se ha podido cargar' : text;
}
