import { repositoryToken } from '../connections/access';
import { type ComponentTree, listComponents } from '../db/projects';
import { Problem } from '../http/problem';
import { readPackage } from '../providers/github';
import { readLatest } from '../providers/npm';
import type { Services } from '../services';

const MAX_SOURCES = 20;

type Dependencies = Record<string, string>;

/** The other components that install a library, by themselves or through another library. */
export async function listDependents(services: Services, userId: string, libraryId: string) {
  const components = await listComponents(services.database, userId);
  const library = components.find(({ id }) => id === libraryId);
  if (!library?.externalId || library.target !== 'npm') throw new Problem('notFound');

  const others = components.filter(({ id }) => id !== libraryId);
  const installed = await readDependencies(services, userId, others);
  const found = others.flatMap((component) => {
    const range = installed.get(sourceOf(component))?.[library.externalId ?? ''];
    return range ? [{ component, range, through: null as string | null }] : [];
  });
  const reached = new Set(found.map(({ component }) => component.id));
  for (const { component: direct } of [...found]) {
    if (direct.target !== 'npm') continue;
    for (const component of others) {
      if (reached.has(component.id)) continue;
      if (!installed.get(sourceOf(component))?.[direct.externalId ?? '']) continue;
      reached.add(component.id);
      found.push({ component, range: '', through: direct.name });
    }
  }
  return found.map(({ component: { id, name, target }, range, through }) => ({
    id,
    name,
    target,
    range: range || null,
    through,
  }));
}

/** Components of the same repository share its package.json, so it is read only once. */
const sourceOf = ({ target, externalId, repository }: ComponentTree) =>
  target === 'npm' ? `npm:${externalId}` : `github:${repository}`;

async function readDependencies(services: Services, userId: string, components: ComponentTree[]) {
  const sources = new Map(components.map((component) => [sourceOf(component), component]));
  const readable = [...sources].filter(([, { target, repository }]) =>
    target === 'npm' ? true : Boolean(repository),
  );
  const read = async ({ target, externalId, repository }: ComponentTree) => {
    if (target === 'npm') return (await readLatest(externalId ?? '')).dependencies;
    const token = await repositoryToken(services, userId, repository, { contents: 'read' });
    return (await readPackage(token, repository ?? '', '', 'HEAD'))?.dependencies ?? {};
  };
  const answers = await Promise.allSettled(
    readable.slice(0, MAX_SOURCES).map(([, component]) => read(component)),
  );
  const [failure] = answers.filter((answer) => answer.status === 'rejected');
  if (failure && answers.every(({ status }) => status === 'rejected')) throw failure.reason;
  return new Map<string, Dependencies>(
    answers.flatMap((answer, index) => {
      const source = readable[index]?.[0];
      return source && answer.status === 'fulfilled' ? [[source, answer.value] as const] : [];
    }),
  );
}
