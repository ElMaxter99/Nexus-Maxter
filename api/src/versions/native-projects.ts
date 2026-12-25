import type { RepositoryFile } from '../providers/github-setup';
import { readFile } from '../providers/github-versions';
import { listFiles } from './repository';

export type Platform = 'android' | 'ios';
export type NativeProject = { platform: Platform; path: string; content: string };

const GRADLE_NAME = /\bversionName(\s*=\s*|\s+)(["'])([^"'$]*)\2/;
const GRADLE_CODE = /\bversionCode(\s*=\s*|\s+)(\d+)/;
const XCODE_NAME = /\bMARKETING_VERSION = "?([\d.]+)"?;/g;
const XCODE_CODE = /\bCURRENT_PROJECT_VERSION = (\d+);/g;

const paths: Record<Platform, RegExp> = {
  android: /^android\/app\/build\.gradle(\.kts)?$/,
  ios: /^ios\/([^/]+\/)?[^/]+\.xcodeproj\/project\.pbxproj$/,
};
const platforms = ['android', 'ios'] as const;

/** The projects of each store that say their own number, next to the package.json of the app. */
export async function readNativeProjects(
  token: string,
  repository: string,
  { commit, directory }: { commit: string; directory: string },
): Promise<NativeProject[]> {
  const root = directory ? `${directory}/` : '';
  const files = await listFiles(token, repository, commit);
  const found = platforms.flatMap((platform) =>
    files
      .filter(
        (path) =>
          path.startsWith(root) &&
          paths[platform].test(path.slice(root.length)) &&
          !path.includes('/Pods/'),
      )
      .map((path) => ({ platform, path })),
  );
  const projects = await Promise.all(
    found.map(async (project) => ({
      ...project,
      content: (await readFile(token, repository, project.path, commit)) ?? '',
    })),
  );
  return projects.filter((project) => numbersIn(project).length > 0);
}

const numbersIn = ({ platform, content }: NativeProject): string[] =>
  platform === 'android'
    ? [GRADLE_NAME.exec(content)?.[3]].filter((name) => name !== undefined)
    : [...content.matchAll(XCODE_NAME)].map(([, name = '']) => name);

export const hasVersion = (project: NativeProject, version: string) =>
  numbersIn(project).every((number) => number === version);

/** The stores only take a build whose own number is higher than the last one. */
export function withVersion(
  { platform, path, content }: NativeProject,
  version: string,
): RepositoryFile {
  if (platform === 'android') {
    return {
      path,
      content: content
        .replace(GRADLE_NAME, (_, space, quote) => `versionName${space}${quote}${version}${quote}`)
        .replace(GRADLE_CODE, (_, space, code) => `versionCode${space}${Number(code) + 1}`),
    };
  }
  const builds = [...content.matchAll(XCODE_CODE)].map(([, code]) => Number(code));
  return {
    path,
    content: content
      .replace(XCODE_NAME, `MARKETING_VERSION = ${version};`)
      .replace(XCODE_CODE, `CURRENT_PROJECT_VERSION = ${Math.max(...builds) + 1};`),
  };
}
