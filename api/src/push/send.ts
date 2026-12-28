import { Problem } from '../http/problem';
import { sendPush } from '../providers/web-push';
import type { Services } from '../services';
import { dropDevice, listOpenDevices } from './devices';
import { pushKey } from './key';
import { type PushText, pushPayload } from './message';

/** Fails only when no device got it, because repeating it would ring twice in the others. */
export async function pushToDevices(services: Services, userId: string, text: PushText) {
  const devices = await listOpenDevices(services, userId);
  if (devices.length === 0) return;
  const sender = { key: await pushKey(services), origin: services.origin, now: services.now() };
  const payload = pushPayload(text, services);
  const results = await Promise.allSettled(
    devices.map(async (device) => {
      try {
        await sendPush(sender, device, payload);
        return true;
      } catch (error) {
        if (!(error instanceof Problem && error.details.reason === 'missing')) throw error;
        await dropDevice(services, userId, device.id);
        return false;
      }
    }),
  );
  if (results.some((result) => result.status === 'fulfilled' && result.value)) return;
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}
