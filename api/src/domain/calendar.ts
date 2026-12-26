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

export function isWeekend(moment: Date): boolean {
  return isWeekendDay(localDate(moment));
}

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
