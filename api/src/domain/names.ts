export function componentLabel(project: string, component: string): string {
  return component.toLowerCase().startsWith(project.toLowerCase())
    ? component
    : `${project} · ${component}`;
}

export const shortCommit = (commit: string) => commit.slice(0, 7);

export function versionLabel(version: string | null, commit: string): string;
export function versionLabel(version: string | null, commit: string | null): string | null;
export function versionLabel(version: string | null, commit: string | null) {
  return version ?? (commit && shortCommit(commit));
}
