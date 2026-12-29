import { deliverAlerts } from './alerts/outbox';
import { purgeActivity } from './audit/activity';
import { purgeMails } from './audit/mails';
import { checkOldestConnection } from './connections/check';
import { checkOldestIntegration } from './integrations/health';
import { runAwaitedNexus } from './nexus/awaited';
import { purgeNexusRuns } from './nexus/history';
import { runNexusSchedules } from './nexus/schedule-runs';
import { refreshRunning } from './operations/operations';
import { refreshOldest } from './projects/refresh-oldest';
import { deploymentGateway } from './schedules/gateway';
import { purgeRuns } from './schedules/history';
import { runDueSchedules } from './schedules/runner';
import type { Services } from './services';
import { purgePeople } from './telegram/people';
import { runAwaitedVersions } from './versions/awaited';

const tasks = {
  runningDeployments: (services: Services) => refreshRunning(services, 1),
  /** All of them together would go over what a Worker can ask for in one run. */
  schedules: async (services: Services) =>
    (await runAwaitedNexus(services)) ||
    (await runAwaitedVersions(services)) ||
    (await runNexusSchedules(services)) ||
    runDueSchedules(services, deploymentGateway),
  alerts: deliverAlerts,
  components: refreshOldest,
  connections: checkOldestConnection,
  integrations: checkOldestIntegration,
  audit: purgeAudit,
};

export async function runScheduledWork(services: Services) {
  for (const [name, run] of Object.entries(tasks)) {
    try {
      await run(services);
    } catch (error) {
      console.error(`Scheduled work failed: ${name}`, error);
    }
  }
}

async function purgeAudit(services: Services) {
  if (services.now().getUTCMinutes() !== 0) return;
  await purgeMails(services);
  await purgeActivity(services);
  await purgePeople(services);
  await purgeRuns(services);
  await purgeNexusRuns(services);
}
