import type { AlertPreferences } from '../telegram/telegram';

export type PushDevice = { id: string; name: string; createdAt: string };

export type Push = { key: string; alerts: AlertPreferences; devices: PushDevice[] };

const SHOWN_DEVICES = 2;

export function devicesText(devices: PushDevice[]) {
  if (devices.length === 0) return '';
  const names = [...new Set(devices.map(({ name }) => name.split(',')[0] ?? name))];
  return names.length > SHOWN_DEVICES || names.length < devices.length
    ? `${devices.length} dispositivos`
    : new Intl.ListFormat('es').format(names);
}
