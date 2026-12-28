import { localDay } from '../schedules/schedule';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const dayAndMonth = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
const withYear = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });

/** The days are counted at midnight in Greenwich, where they all last the same. */
const mondayOf = (moment: Date) => {
  const day = Date.parse(localDay(moment));
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
};

export const isThisWeek = (moment: string, now = new Date()) =>
  mondayOf(new Date(moment)) === mondayOf(now);

function weekName(monday: number, now: Date) {
  const weeksAgo = (mondayOf(now) - monday) / WEEK;
  if (weeksAgo === 0) return 'Esta semana';
  if (weeksAgo === 1) return 'Semana pasada';
  const localDate = (day: number) => {
    const date = new Date(day);
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  };
  const [first, last] = [localDate(monday), localDate(monday + WEEK - DAY)];
  const end = (last.getFullYear() === now.getFullYear() ? dayAndMonth : withYear).format(last);
  return first.getMonth() === last.getMonth()
    ? `${first.getDate()} – ${end}`
    : `${dayAndMonth.format(first)} – ${end}`;
}

export function groupByWeek<Item>(
  items: Item[],
  dateOf: (item: Item) => string,
  now = new Date(),
): { name: string; items: Item[] }[] {
  const weeks = new Map<number, Item[]>();
  for (const item of items) {
    const monday = mondayOf(new Date(dateOf(item)));
    weeks.set(monday, [...(weeks.get(monday) ?? []), item]);
  }
  return [...weeks]
    .sort(([one], [other]) => other - one)
    .map(([monday, items]) => ({ name: weekName(monday, now), items }));
}
