import { z } from 'zod';

const upTo = (maximum: number) => z.number().int().min(1).max(maximum);
const HOUR = 60;
const DAY = 24 * HOUR;
const muteMinutes = z.literal([10, HOUR, DAY, 7 * DAY]);

export const limitsRequest = z.object({
  automatic: z.boolean(),
  messagesPerMinute: upTo(60),
  warnings: upTo(10),
  firstMuteMinutes: muteMinutes,
  nextMuteMinutes: muteMinutes,
  mutes: upTo(10),
  forgetAfterDays: z.literal([7, 30, 90]).nullable(),
  onlyConnected: z.boolean(),
});

export type Limits = z.infer<typeof limitsRequest>;

export const defaultLimits: Limits = {
  automatic: true,
  messagesPerMinute: 10,
  warnings: 2,
  firstMuteMinutes: HOUR,
  nextMuteMinutes: DAY,
  mutes: 3,
  forgetAfterDays: 30,
  onlyConnected: false,
};
