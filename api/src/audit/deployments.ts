import { labelOf, versionsOf } from '../alerts/describe';
import type { Device } from '../auth/sessions';
import type { Task } from '../operations/drivers/driver';
import { recordActivity } from './activity';

/** Without a device, Nexus started it by itself because it was scheduled. */
export async function recordDeployment(task: Task, device?: Device) {
  const { services, operation } = task;
  await recordActivity(
    services,
    { userId: operation.userId, device: null, place: null, ...device },
    { action: 'deployment', summary: await summarize(task), operationId: operation.id },
  );
}

export async function describeRefusal(task: Task, outcome: 'rechazado' | 'cancelado') {
  const place = task.operation.environment.toUpperCase();
  return `Despliegue de ${await release(task)} ${outcome} en ${place}`;
}

async function summarize(task: Task) {
  const { services, component, operation } = task;
  const place = component.target === 'npm' ? 'npm' : operation.environment.toUpperCase();
  if (operation.kind === 'rollback') {
    const [label, { version }] = await Promise.all([
      labelOf(services, component),
      versionsOf(task),
    ]);
    return `${label} vuelve a ${version} en ${place}`;
  }
  if (operation.method === 'tag' && operation.environment === 'pro') {
    return `Crear ${await release(task)} y desplegarla en ${place}`;
  }
  const verb = component.target === 'npm' ? 'Publicar' : 'Desplegar';
  return `${verb} ${await release(task)} en ${place}`;
}

async function release(task: Task) {
  const [label, { version }] = await Promise.all([
    labelOf(task.services, task.component),
    versionsOf(task),
  ]);
  return `${label} ${version}`;
}
