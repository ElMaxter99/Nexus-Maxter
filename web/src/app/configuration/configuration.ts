import type { EnvironmentName } from '../projects/project-details';

export const environmentNames = ['pre', 'pro'] as const;
export const SECRET_MASK = '••••••••••';

export type Recipients = {
  server?: string;
  personal?: string;
  recovery?: string;
  viewer?: string;
};
export type VariableKind = 'value' | 'secret';
export type Variable = {
  name: string;
  kind: VariableKind | 'none';
  value?: string;
  hidden?: boolean;
  /** What it is in PRE, when PRO does not have it. */
  expected?: VariableKind;
  change: 'added' | 'changed' | 'removed' | null;
  previous?: string | null;
};
export type LinkedServer = {
  name: string;
  passkey: string;
  version: number | null;
  appliedAt: string | null;
};
export type Configuration = {
  repository: string;
  path: string;
  recipients: Recipients;
  /** The one that is connected, while the repository still encrypts for it. */
  server: LinkedServer | null;
  published: { version: number; createdAt: string; fingerprint: string } | null;
  unsigned: boolean;
  files: Record<string, string>;
  variables: Variable[];
  missing: string[];
};
export type ConfigurationVersion = {
  commit: string;
  author: string;
  version: number;
  createdAt: string;
  changed: string[];
};
export type Change =
  | { kind: 'value'; value: string }
  | { kind: 'secret'; value: string; hidden: boolean }
  | { kind: 'removed' };

export const changeLabels = { added: 'Nueva', changed: 'Cambiada', removed: 'Borrada' } as const;

export const configurationPath = (componentId: string, environment: EnvironmentName) =>
  `/components/${componentId}/configuration/${environment}`;

export const isSecret = ({ kind, expected }: Variable) =>
  kind === 'secret' || (kind === 'none' && expected === 'secret');

/** The hidden ones cannot be opened from Nexus. */
export const canBeSeen = ({ kind, hidden }: Variable) => kind === 'secret' && !hidden;

export const isSet = ({ kind }: Variable) => kind !== 'none';

/** What the person has to see: what has a value, what is missing and what is about to go. */
export const listed = ({ variables, missing }: Configuration) =>
  variables.filter(({ name, kind, change }) => kind !== 'none' || change || missing.includes(name));

export const nextVersion = ({ published }: Configuration) => (published?.version ?? 0) + 1;

/** When each variable changed for the last time, as far as the known versions tell. */
export function changeDates(versions: ConfigurationVersion[]) {
  const dates = new Map<string, string>();
  for (const { changed, createdAt } of versions) {
    for (const name of changed) if (!dates.has(name)) dates.set(name, createdAt);
  }
  return dates;
}

export type Comparison = {
  name: string;
  pre: Variable | undefined;
  pro: Variable | undefined;
  state: 'different' | 'same' | 'secret' | 'missingInPre' | 'missingInPro';
  required: boolean;
};

const comparisonOrder = ['different', 'missingInPre', 'missingInPro', 'secret', 'same'];

export function compare(pre: Configuration, pro: Configuration): Comparison[] {
  const [inPre, inPro] = [pre, pro].map(
    ({ variables }) => new Map(variables.filter(isSet).map((found) => [found.name, found])),
  ) as [Map<string, Variable>, Map<string, Variable>];
  return [...new Set([...inPre.keys(), ...inPro.keys()])]
    .map((name) => {
      const row = { name, pre: inPre.get(name), pro: inPro.get(name) };
      const required = pre.missing.includes(name) || pro.missing.includes(name);
      return { ...row, state: stateOf(row), required };
    })
    .toSorted(
      (one, other) =>
        comparisonOrder.indexOf(one.state) - comparisonOrder.indexOf(other.state) ||
        (one.name < other.name ? -1 : 1),
    );
}

function stateOf({ pre, pro }: Pick<Comparison, 'pre' | 'pro'>): Comparison['state'] {
  if (!pre) return 'missingInPre';
  if (!pro) return 'missingInPro';
  if (pre.value === undefined || pro.value === undefined) return 'secret';
  return pre.value === pro.value ? 'same' : 'different';
}
