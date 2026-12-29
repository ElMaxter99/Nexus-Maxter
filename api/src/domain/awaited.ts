/** Less than a minute, so that no pass of the clock is missed. */
const LOOK_EVERY = 50_000;
const LEASE = 5 * 60_000;
const LONGEST_WAIT = 24 * 60 * 60_000;

export const nextAttempt = (now: Date) => new Date(now.getTime() + LOOK_EVERY);
export const leaseEnd = (now: Date) => new Date(now.getTime() + LEASE);
export const isOverdue = ({ createdAt }: { createdAt: Date }, now: Date) =>
  now.getTime() - createdAt.getTime() > LONGEST_WAIT;
