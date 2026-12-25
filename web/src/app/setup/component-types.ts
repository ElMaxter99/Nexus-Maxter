import type { Target } from '../ui/target-icon';

export type ComponentType = {
  target: Target;
  label: string;
  short: string;
  detail: string;
  provider?: 'vercel' | 'render';
};

export const componentTypes: ComponentType[] = [
  {
    target: 'server',
    label: 'Servidor con Docker',
    short: 'Servidor',
    detail: 'GitHub Actions y Raspberry Pi',
  },
  { target: 'vercel', label: 'Web', short: 'Web', detail: 'Vercel', provider: 'vercel' },
  {
    target: 'render',
    label: 'Backend en la nube',
    short: 'Backend',
    detail: 'Render',
    provider: 'render',
  },
  {
    target: 'mobile',
    label: 'App móvil con Capacitor',
    short: 'App móvil',
    detail: 'Android e iOS',
  },
  { target: 'npm', label: 'Librerías', short: 'Librerías', detail: 'npm' },
];
