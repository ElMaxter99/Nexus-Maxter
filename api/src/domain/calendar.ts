export const TIME_ZONE = 'Europe/Madrid';
export const repetitions = ['once', 'daily', 'weekdays', 'weekly'] as const;

export type Repetition = (typeof repetitions)[number];
export type Timetable = { date: string; time: string; repeat: Repetition };

const DAY = 24 * 60 * 60_000;

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function localDate(moment: Date): string {
  return new Date(wallTime(moment)).toISOString().slice(0, 10);
}

const localTime = (moment: Date) => new Date(wallTime(moment)).toISOString().slice(11, 16);

// A time skipped by the clock change moves forward; a repeated one means the first.
export function momentAt(date: string, time: string): Date {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const before = offsetAt(wall - DAY);
  const after = offsetAt(wall + DAY);
  const matches = (offset: number) => offsetAt(wall - offset) === offset;
  return new Date(wall - (!matches(before) && matches(after) ? after : before));
}

export function nextRun({ date, time, repeat }: Timetable, after: Date): Date | null {
  if (repeat === 'once') {
    const moment = momentAt(date, time);
    return moment > after ? moment : null;
  }
  const today = localDate(after);
  let day = date > today ? date : today;
  while (!happensOn(day, date, repeat) || momentAt(day, time) <= after) day = addDay(day);
  return momentAt(day, time);
}

export const laterThatDay = (moment: Date, time: string) => momentAt(localDate(moment), time);

/** Weekdays go from 1, Monday, to 7. */
export function nextTime(time: string, day: number | null, after: Date): Date {
  let date = localDate(after);
  while ((day && weekday(date) !== day % 7) || momentAt(date, time) <= after) date = addDay(date);
  return momentAt(date, time);
}

export type DeploymentRules = {
  avoidWeekends: boolean;
  avoidHours: boolean;
  closesAt: string;
  opensAt: string;
};
export const ruleBreaks = ['weekend', 'hours'] as const;
export type RuleBreak = (typeof ruleBreaks)[number];

/** The first moment that the rules allow, and the one that did not allow the moment asked for. */
export function allowedFrom(
  moment: Date,
  { avoidWeekends, avoidHours, closesAt, opensAt }: DeploymentRules,
): { at: Date; movedBy: RuleBreak | null } {
  let day = localDate(moment);
  let time = localTime(moment);
  let movedBy: RuleBreak | null = null;
  const overnight = closesAt > opensAt;
  const isClosed = overnight
    ? time >= closesAt || time < opensAt
    : time >= closesAt && time < opensAt;
  if (avoidHours && isClosed) {
    if (overnight && time >= closesAt) day = addDay(day);
    time = opensAt;
    movedBy = 'hours';
  }
  if (avoidWeekends && isWeekendDay(day)) {
    while (isWeekendDay(day)) day = addDay(day);
    movedBy = 'weekend';
  }
  return { at: movedBy ? momentAt(day, time) : moment, movedBy };
}

export type ClosedTimes = {
  avoidWeekends: boolean;
  hours: Pick<DeploymentRules, 'closesAt' | 'opensAt'>[];
};

/** The first moment that all of them allow, or none when together they never open. */
export function firstOpening(
  moment: Date,
  { avoidWeekends, hours }: ClosedTimes,
): { at: Date | null; movedBy: RuleBreak | null } {
  const all: DeploymentRules[] = [
    { avoidWeekends, avoidHours: false, closesAt: '', opensAt: '' },
    ...hours.map((closed) => ({ avoidWeekends, avoidHours: true, ...closed })),
  ];
  let at = moment;
  let movedBy: RuleBreak | null = null;
  for (let round = 0; round <= 2 * all.length; round++) {
    const before = at;
    for (const rules of all) {
      const next = allowedFrom(at, rules);
      at = next.at;
      if (movedBy !== 'weekend') movedBy = next.movedBy ?? movedBy;
    }
    if (at === before) return { at, movedBy };
  }
  return { at: null, movedBy };
}

function happensOn(day: string, start: string, repeat: Repetition) {
  if (repeat === 'weekdays') return !isWeekendDay(day);
  if (repeat === 'weekly') return weekday(day) === weekday(start);
  return true;
}

function isWeekendDay(day: string) {
  return weekday(day) % 6 === 0;
}

function weekday(day: string) {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

function addDay(day: string) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
}

function offsetAt(time: number) {
  const second = Math.floor(time / 1000) * 1000;
  return wallTime(new Date(second)) - second;
}

function wallTime(moment: Date) {
  const parts = Object.fromEntries(
    clock.formatToParts(moment).map(({ type, value }) => [type, Number(value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}
