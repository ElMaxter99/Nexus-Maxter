import { deliverFailureAlerts } from './alerts/failures';
import { refreshRunning } from './operations/operations';
import { refreshOldest } from './projects/refresh-oldest';
import { deploymentGateway } from './schedules/gateway';
import { runDueSchedules } from './schedules/runner';
import type { Services } from './services';

const tasks = {
  runningDeployments: (services: Services) => refreshRunning(services, 1),
  schedules: (services: Services) => runDueSchedules(services, deploymentGateway),
  failureAlerts: deliverFailureAlerts,
  components: refreshOldest,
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
