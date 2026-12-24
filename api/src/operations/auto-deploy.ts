import { and, eq } from 'drizzle-orm';
import { autoDeployPauses } from '../db/schema';
import type { Services } from '../services';
import type { Component, Task } from './drivers/driver';
import { readRenderTrigger, setRenderTrigger } from './drivers/render';
import { setVercelAutoDeploy } from './drivers/vercel';

type Target = { services: Services; component: Component };

const pauseOf = ({ userId, id }: Component) =>
  and(eq(autoDeployPauses.userId, userId), eq(autoDeployPauses.componentId, id));

export async function findPause({ services, component }: Target) {
  const [pause] = await services.database.select().from(autoDeployPauses).where(pauseOf(component));
  return pause;
}

export async function pauseAutoDeploy(task: Task) {
  let previousTrigger: string | null = null;
  if (task.component.target === 'render') {
    previousTrigger = await readRenderTrigger(task);
    if (previousTrigger === 'off') return;
    await setRenderTrigger(task, 'off');
  } else if (task.operation.method !== 'instant') {
    await setVercelAutoDeploy(task, false);
  }
  await task.services.database
    .insert(autoDeployPauses)
    .values({
      userId: task.component.userId,
      componentId: task.component.id,
      operationId: task.operation.id,
      previousTrigger,
      createdAt: task.services.now(),
    })
    .onConflictDoNothing();
}

export async function resumeAutoDeploy(target: Target) {
  const pause = await findPause(target);
  if (!pause) return;
  if (target.component.target === 'render') {
    await setRenderTrigger(target, pause.previousTrigger ?? 'commit');
  } else {
    await setVercelAutoDeploy(target, true);
  }
  await forgetPause(target);
}

export async function undoPause(task: Task) {
  const pause = await findPause(task);
  if (pause?.operationId === task.operation.id) await resumeAutoDeploy(task);
}

export async function forgetPause({ services, component }: Target) {
  await services.database.delete(autoDeployPauses).where(pauseOf(component));
}
