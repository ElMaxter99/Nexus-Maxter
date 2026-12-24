import { deliverFailureAlerts } from './alerts/failures';
import type { Services } from './services';

const tasks = [deliverFailureAlerts];

export async function runScheduledWork(services: Services) {
  for (const task of tasks) {
    try {
      await task(services);
    } catch (error) {
      console.error(`Scheduled work failed: ${task.name}`, error);
    }
  }
}
