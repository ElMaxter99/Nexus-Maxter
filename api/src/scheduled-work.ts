import { deliverAlerts } from './alerts/outbox';
import { checkOldestConnection } from './connections/check';
import { refreshRunning } from './operations/operations';
import { refreshOldest } from './projects/refresh-oldest';
import { deploymentGateway } from './schedules/gateway';
import { runDueSchedules } from './schedules/runner';
import type { Services } from './services';

const tasks = {
  runningDeployments: (services: Services) => refreshRunning(services, 1),
  schedules: (services: Services) => runDueSchedules(services, deploymentGateway),
  alerts: deliverAlerts,
  components: refreshOldest,
  connections: checkOldestConnection,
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
