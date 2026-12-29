import semver from 'semver';
import { Problem } from '../http/problem';
import { readPackageFiles } from '../providers/github-setup';
import type { Services } from '../services';
import { readRepositories } from './access';
import { listNpmPackages } from './npm-accounts';

export type UnpublishedPackage = { name: string; version: string; repository: string };

/** Packages of the user's repositories that belong to a connected account and npm does not have. */
export async function listUnpublishedPackages(
  services: Services,
  userId: string,
): Promise<UnpublishedPackage[]> {
  const [accounts, files] = await Promise.all([
    listNpmPackages(services, userId),
    readRepositories(services, userId, { contents: 'read', metadata: 'read' }, readPackageFiles),
  ]).catch((error) => {
    if (error instanceof Problem && error.code === 'notFound') return [[], []];
    throw error;
  });
  const found = files.flatMap(({ repository, file }) => {
    const { name = '', private: isPrivate, version: declared } = file;
    const version = semver.valid(declared);
    const account = accounts.find((account) => name.startsWith(`@${account.name}/`));
    const isNew = account?.packages && !account.packages.includes(name);
    return isNew && !isPrivate && version ? [{ name, version, repository }] : [];
  });
  return [...new Map(found.reverse().map((one) => [one.name, one])).values()].toSorted((a, b) =>
    a.name.localeCompare(b.name),
  );
}
