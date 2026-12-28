export type AlertPreferences = Record<
  'proFailure' | 'preFailure' | 'approvalPending' | 'connections' | 'success',
  boolean
>;

export type TelegramAccount = {
  name: string;
  enabled: boolean;
  lostAccess: boolean;
  lastAlertAt: string | null;
  alerts: AlertPreferences;
};

export type Telegram = {
  bot: string | null;
  account: TelegramAccount | null;
  projects: { id: string; name: string; enabled: boolean }[];
};

export const isConnected = ({ account }: Telegram) => !!account && !account.lostAccess;

export function accountStatus({ lostAccess, enabled }: TelegramAccount) {
  if (lostAccess) return { kind: 'bad', label: 'Sin acceso' } as const;
  return enabled
    ? ({ kind: 'ok', label: 'Conectado' } as const)
    : ({ kind: 'off', label: 'En pausa' } as const);
}
