import type { ActivityEntry } from '../audit/activity';
import type { integrationProviders } from '../db/schema';
import type { publicIntegration } from '../integrations/settings';
import type { publicMailSettings } from '../mail/settings';

type Mail = Awaited<ReturnType<typeof publicMailSettings>>;
type Integration = Awaited<ReturnType<typeof publicIntegration>>;

const mailProviderNames = { resend: 'Resend', smtp: 'SMTP' } as const;
const integrationNames = { github: 'GitHub', vercel: 'Vercel', telegram: 'Telegram' } as const;

export function describeMailChange(before: Mail, after: Mail): ActivityEntry {
  const action = 'settings';
  if (!before || !after) return { action, summary: 'Correo configurado' };
  if (before.provider !== after.provider) {
    return {
      action,
      summary: 'Proveedor del correo cambiado',
      change: {
        before: mailProviderNames[before.provider],
        after: mailProviderNames[after.provider],
      },
    };
  }
  if (before.sender !== after.sender) {
    return {
      action,
      summary: 'Remitente del correo cambiado',
      change: { before: before.sender, after: after.sender },
    };
  }
  return { action, summary: 'Correo actualizado' };
}

export function describeIntegrationChange(
  provider: (typeof integrationProviders)[number],
  before: Integration,
  after: Integration,
): ActivityEntry {
  const [old, current] = [before, after].map(identifierOf);
  return {
    action: 'settings',
    summary: `Integración de ${integrationNames[provider]} ${before ? 'cambiada' : 'configurada'}`,
    ...(old && current && old !== current && { change: { before: old, after: current } }),
  };
}

function identifierOf(integration: Integration | undefined) {
  if (!integration) return null;
  if ('appId' in integration) return `App ${integration.appId}`;
  return 'slug' in integration ? integration.slug : `@${integration.username}`;
}
