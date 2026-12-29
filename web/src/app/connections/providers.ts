import { ApiProblem } from '../core/api';
import type { IconName } from '../ui/icons';

export type Provider = 'github' | 'vercel' | 'render' | 'npm';

type ProviderInfo = {
  name: string;
  icon: IconName;
  permissions?: string[];
  searching?: string;
  secret?: { path: string; label: string; create: string; url: string };
};

export const providers: Record<Provider, ProviderInfo> = {
  github: {
    name: 'GitHub',
    icon: 'branch',
    permissions: [
      'Leer repositorios y versiones',
      'Lanzar despliegues',
      'Abrir PR',
      'Guardar secretos',
    ],
    searching: 'Buscar repositorios',
  },
  vercel: {
    name: 'Vercel',
    icon: 'globe',
    permissions: ['Leer proyectos y despliegues', 'Desplegar y volver atrás'],
    searching: 'Buscar proyectos',
    secret: {
      path: '/connections/vercel/token',
      label: 'Token de Vercel',
      create: 'Crear token en Vercel',
      url: 'https://vercel.com/account/settings/tokens',
    },
  },
  render: {
    name: 'Render',
    icon: 'cloud',
    secret: {
      path: '/connections/render',
      label: 'Clave de Render',
      create: 'Crear clave en Render',
      url: 'https://dashboard.render.com/u/settings#api-keys',
    },
  },
  npm: { name: 'npm', icon: 'package' },
};

export const isProvider = (value: string): value is Provider => value in providers;

export type Connection = {
  provider: Provider;
  account: string | null;
  accounts?: number;
  integrationConfigured?: boolean;
  lostAccess?: boolean;
  expiresAt?: string | null;
};

export type Use = { component: string; project: string };

export type ConnectionDetails = {
  provider: Provider;
  account: string;
  inUse: Use[];
  lostAccess?: boolean;
  expiresAt?: string | null;
  accounts?: { name: string; kind: 'personal' | 'organization'; repositories: number }[];
  projects?: number;
  services?: number;
  manageUrl?: string;
};

export type NpmAccount = {
  name: string;
  libraries: number | null;
  inUse: Use[];
  key?: { savedAt: string; accepted: boolean | null } | null;
};

export type NpmDetails = { libraries: number; npmAccounts: NpmAccount[] };

export function npmRejection(error: unknown) {
  if (!(error instanceof ApiProblem)) return undefined;
  if (error.code === 'nameTaken') return 'Ya está añadida';
  const missing = error.code === 'notFound' || error.code === 'invalidRequest';
  return missing ? 'No existe en npm' : undefined;
}
