export function componentLabel(project: string, component: string): string {
  return component.toLowerCase().startsWith(project.toLowerCase())
    ? component
    : `${project} · ${component}`;
}

export const shortCommit = (commit: string) => commit.slice(0, 7);

type Named<Commit> = { version: string | null; commit: Commit; number?: number | null };

export function versionLabel(named: Named<string>): string;
export function versionLabel(named: Named<string | null>): string | null;
export function versionLabel({ version, commit, number }: Named<string | null>) {
  return version ?? (number ? `N.º ${number}` : commit && shortCommit(commit));
}
