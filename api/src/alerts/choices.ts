import type { Context } from 'hono';
import type { alertChannels } from '../db/schema';
import { readBody } from '../http/request';
import type { SessionVariables } from '../http/session';
import { readPushPreferences, savePushPreferences } from '../push/devices';
import type { Services } from '../services';
import { findAccount, updateAccount } from '../telegram/accounts';
import {
  adminPreferencesRequest,
  readAdminPreferences,
  saveAdminPreferences,
} from './admin-preferences';
import {
  type Preferences,
  preferencesRequest,
  readPreferences,
  savePreferences,
} from './preferences';

type Channel = (typeof alertChannels)[number];
type Store = {
  read: (services: Services, userId: string) => Promise<Preferences | undefined>;
  save: (services: Services, userId: string, alerts: Preferences) => Promise<unknown>;
};

const stores: Record<Channel, Store> = {
  mail: {
    read: (services, userId) => readPreferences(services, userId),
    save: (services, userId, alerts) => savePreferences(services, userId, alerts),
  },
  telegram: {
    read: async (services, userId) => (await findAccount(services, userId))?.alerts,
    save: (services, userId, alerts) => updateAccount(services, userId, { alerts }),
  },
  push: {
    read: (services, userId) => readPushPreferences(services, userId),
    save: (services, userId, alerts) => savePushPreferences(services, userId, alerts),
  },
};

/** A superadmin chooses between other alerts than the rest. */
export async function readChoices(
  services: Services,
  context: Context<SessionVariables>,
  channel: Channel,
) {
  const { id, role } = context.get('session').user;
  if (role === 'superadmin') return (await readAdminPreferences(services, id))[channel];
  return stores[channel].read(services, id);
}

export async function saveChoices(
  services: Services,
  context: Context<SessionVariables>,
  channel: Channel,
) {
  const { id, role } = context.get('session').user;
  if (role === 'superadmin') {
    const alerts = await readBody(context, adminPreferencesRequest);
    await saveAdminPreferences(services, id, channel, alerts);
    return alerts;
  }
  const alerts = await readBody(context, preferencesRequest);
  await stores[channel].save(services, id, alerts);
  return alerts;
}
