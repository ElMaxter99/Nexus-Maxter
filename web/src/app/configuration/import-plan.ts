import type { EnvironmentName } from '../projects/project-details';
import { type Configuration, isSecret, isSet, type VariableKind } from './configuration';

const HARMLESS =
  /^(true|false|\d{1,9}|[a-z]{2}(-[A-Z]{2})?|debug|info|warn|error|development|production|staging|test)$/;
const SENSITIVE =
  /KEY|SECRET|TOKEN|PASS|PWD|CREDENTIAL|PRIVATE|SALT|SIGNATURE|COOKIE|AUTH|DSN|WEBHOOK|URI/;
const ORIGINS = /^https?:\/\/[\w.-]+(:\d+)?\/?(,\s*https?:\/\/[\w.-]+(:\d+)?\/?)*$/;
const NEVER_SEEN = /^ENCRYPTION_KEY$/;
const NEVER_SEEN_IN_PRO = /(MONGO|DATABASE|POSTGRES|MYSQL).*_UR[IL]$/;
const KEY_FILE = /[^/\\]\.(pem|key|crt|cer)$/;

export type ImportState = 'added' | 'changed' | 'same' | 'empty';
export type Candidate = {
  name: string;
  value: string;
  kind: VariableKind;
  /** With several lines it can only be a secret. */
  fixed: boolean;
  hidden: boolean;
  state: ImportState;
};
export type FileCandidate = { name: string; isKnown: boolean; hidden: boolean };

/** Anything that is not clearly harmless is a secret until the person says otherwise. */
export function looksSecret(name: string, value: string) {
  if (!value || pointsToFile(name, value)) return false;
  return SENSITIVE.test(name) || !(HARMLESS.test(value) || ORIGINS.test(value));
}

const pointsToFile = (name: string, value: string) =>
  name.endsWith('_PATH') && KEY_FILE.test(value);

export const hidesByDefault = (name: string, environment: EnvironmentName) =>
  NEVER_SEEN.test(name) || (environment === 'pro' && NEVER_SEEN_IN_PRO.test(name));

export function planImport(
  values: Map<string, string>,
  configuration: Configuration,
  environment: EnvironmentName,
  chosen: Partial<Record<string, VariableKind>> = {},
): Candidate[] {
  const known = new Map(configuration.variables.map((variable) => [variable.name, variable]));
  return [...values].map(([name, value]) => {
    const present = known.get(name);
    const isMultiline = /[\r\n]/.test(value);
    const kind = kindOf();
    const candidate = {
      name,
      value,
      kind,
      fixed: isMultiline,
      hidden: present?.hidden || hidesByDefault(name, environment),
    };
    return { ...candidate, state: stateOf() };

    function kindOf(): VariableKind {
      if (isMultiline) return 'secret';
      const isKnown = !!present && (isSet(present) || !!present.expected);
      const proposed = isKnown ? isSecret(present) : undefined;
      return chosen[name] ?? ((proposed ?? looksSecret(name, value)) ? 'secret' : 'value');
    }

    function stateOf(): ImportState {
      if (kind === 'secret' && !value) return 'empty';
      if (!present || !isSet(present)) return 'added';
      return present.kind === 'value' && kind === 'value' && present.value === value
        ? 'same'
        : 'changed';
    }
  });
}

/** The keys that the application reads from a file, because the `.env` points to them. */
export function planFiles(
  values: Map<string, string>,
  { variables }: Configuration,
): FileCandidate[] {
  const known = new Map(variables.map((variable) => [variable.name, variable]));
  return [...values]
    .filter(([name, value]) => pointsToFile(name, value))
    .map(([name]) => name.slice(0, -'_PATH'.length))
    .filter((name) => !values.get(name))
    .map((name) => {
      const present = known.get(name);
      return {
        name,
        isKnown: !!present && isSet(present),
        hidden: !!present?.hidden,
      };
    });
}
