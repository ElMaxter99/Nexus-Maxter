import type { ComponentDetails } from '../projects/project-details';

export const NONE = '—';

export function libraryVersions({ environments }: Pick<ComponentDetails, 'environments'>) {
  const npm = environments.find(({ name }) => name === 'pro');
  return {
    published: npm?.deployed?.version ?? NONE,
    repository: npm?.available.version ?? NONE,
  };
}
