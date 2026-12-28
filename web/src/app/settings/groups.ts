import type { IconName } from '../ui/icons';

export type GroupId = 'account' | 'security' | 'alerts' | 'app' | 'connections';

export const groups: { id: GroupId; label: string; icon: IconName; forUsers?: boolean }[] = [
  { id: 'account', label: 'Cuenta', icon: 'user' },
  { id: 'security', label: 'Seguridad', icon: 'shield' },
  { id: 'alerts', label: 'Avisos', icon: 'bell', forUsers: true },
  { id: 'app', label: 'App', icon: 'laptop' },
  { id: 'connections', label: 'Conexiones', icon: 'external', forUsers: true },
];

export function groupPage(id: GroupId) {
  return { path: `/settings/${id}`, label: groups.find((group) => group.id === id)?.label ?? '' };
}
