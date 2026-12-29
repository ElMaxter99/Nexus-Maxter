import type { Check, CheckStatus, Operation, ReleaseNotes } from '../deploy/deployment';
import { checkText } from '../deploy/wording';
import type { Commit } from '../projects/project-details';
import type { Target } from '../ui/target-icon';
import type { ChangelogText } from './changelog-entry';

export type Level = 'patch' | 'minor' | 'major';

export type NextVersion = {
  source: string;
  latest: string | null;
  tag: string | null;
  commits: Commit[];
};

export type VersionSettings = {
  source: string;
  target: string;
  align: string[];
  manifest: string;
  workflow: string;
  changelog: boolean;
};

export type Merge = {
  from: string;
  into: string;
  status: 'waiting' | 'current' | 'merged' | 'conflict';
  changes: number;
  files: string[];
};

export type VersionCheck = {
  name: 'package' | 'native' | 'tag' | 'ci' | 'tagWorkflow' | 'noTagWorkflow' | 'changelog';
  status: CheckStatus;
  blocking: Check['blocking'];
  platforms?: ('android' | 'ios')[];
};

export type Version = {
  id: string;
  tag: string;
  target: string;
  previousTag: string | null;
  status: 'rehearsing' | 'conflict' | 'ready' | 'refused' | 'created';
  refusal: { reason: 'moved' | 'taken' | 'protected'; branch?: string } | null;
  checks: VersionCheck[];
  merges: Merge[];
  /** Null when GitHub did not tell what has changed. */
  notes: ReleaseNotes | null;
  changelog: ChangelogText | null;
  checkedCommit: string;
  commit: string;
  canDeployPre: boolean;
  createdAt: string;
  rehearsedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  component: { id: string; name: string; target: Target; repository: string };
  operation: Operation | null;
};

export type Rehearsal = Version & { choices: Record<Level, string> | null };

const numberOf = (tag: string) => tag.replace(/^v/, '');

const platformNames = { android: 'Android', ios: 'iOS' };

export function versionCheckText({ name, status, platforms = [] }: VersionCheck, tag: string) {
  switch (name) {
    case 'package':
      return status === 'passed'
        ? `Versión ${numberOf(tag)} en package.json`
        : `Subir package.json a ${numberOf(tag)}`;
    case 'native': {
      const projects = listNames(platforms.map((platform) => platformNames[platform]));
      return status === 'passed'
        ? `Versión ${numberOf(tag)} en ${projects}`
        : `Subir ${projects} a ${numberOf(tag)}`;
    }
    case 'tag':
      return status === 'passed' ? `Tag ${tag} libre` : `Tag ${tag} ya existe`;
    case 'tagWorkflow':
      return `Workflow de PRO ${status === 'passed' ? 'con' : 'sin'} tag`;
    case 'noTagWorkflow':
      return `Workflow de PRO ${status === 'passed' ? 'sin' : 'con'} tag`;
    case 'changelog':
      return status === 'none' ? 'Nada que añadir a CHANGELOG.md' : 'CHANGELOG.md sin comprobar';
    default:
      return checkText(name, status);
  }
}

export function refusalText({ refusal, tag }: Pick<Version, 'refusal' | 'tag'>) {
  if (refusal?.reason === 'moved') return `${refusal.branch} ha cambiado durante el ensayo`;
  if (refusal?.reason === 'taken') return `El tag ${tag} ya existe`;
  return 'GitHub no permite mover las ramas';
}

const names = new Intl.ListFormat('es', { type: 'conjunction' });
export const listNames = (list: string[]) => names.format(list);
