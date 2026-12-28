import { groupPage } from '../settings/groups';

/** A superadmin has no connections, so Telegram hangs from the alerts. */
export const telegramPage = (admin: boolean) =>
  admin
    ? { path: '/settings/alerts/telegram', back: groupPage('alerts') }
    : { path: '/connections/telegram', back: groupPage('connections') };
