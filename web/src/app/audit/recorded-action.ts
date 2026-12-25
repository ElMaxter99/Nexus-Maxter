import type { IconName } from '../ui/icons';

export const areaNames = {
  access: 'Acceso',
  account: 'Cuenta',
  users: 'Usuarios',
  configuration: 'Configuración',
  connections: 'Conexiones',
  projects: 'Proyectos',
  deployments: 'Despliegues',
} as const;

const icons: Partial<Record<string, IconName>> = {
  signIn: 'signIn',
  signOut: 'signOut',
  password: 'lock',
  secondFactor: 'shield',
  passkey: 'key',
  sessions: 'signOut',
  alerts: 'mail',
  user: 'user',
  userPassword: 'lock',
  settings: 'gear',
  nexus: 'rocket',
  connection: 'key',
  project: 'package',
  deployment: 'rocket',
  schedule: 'clock',
  rule: 'shield',
};

export const iconOf = (action: string) => icons[action] ?? 'clock';

export const resultBadges = {
  succeeded: { kind: 'ok', label: 'Correcto' },
  failed: { kind: 'bad', label: 'Fallido' },
} as const;

export type RecordedAction = {
  id: string;
  user: { id: string; username: string } | null;
  action: string;
  area: keyof typeof areaNames;
  summary: string;
  status: keyof typeof resultBadges;
  device: string | null;
  place: string | null;
  createdAt: string;
};

export type ActionDetails = RecordedAction & {
  change: { before: string | null; after: string | null } | null;
};
