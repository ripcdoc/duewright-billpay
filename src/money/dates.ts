/** Calendar dates are plain "YYYY-MM-DD" strings and months are "YYYY-MM". Both sort correctly as text. */
export type ISODate = string;
export type Month = string;

export const DEFAULT_TIME_ZONE = 'America/New_York';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The dates that can be entered. Far beyond them, counting by months no longer works. */
export const FIRST_DATE: ISODate = '2000-01-01';
export const LAST_DATE: ISODate = '2199-12-31';

function assertReal(date: string): void {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const [year, month, day] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  if (!m || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError(`Not a real date: ${date}`);
  }
}

/** For dates someone enters. */
export function assertDate(date: string): void {
  assertReal(date);
  if (date < FIRST_DATE || date > LAST_DATE) throw new RangeError(`Use a date from ${FIRST_DATE.slice(0, 4)} to ${LAST_DATE.slice(0, 4)}`);
}

export function assertMonth(month: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new RangeError(`Not a real month: ${month}`);
}

export const monthOf = (date: ISODate): Month => date.slice(0, 7);
export const dayOf = (date: ISODate): number => Number(date.slice(8, 10));

const monthIndex = (month: Month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

export function addMonths(month: Month, count: number): Month {
  const i = monthIndex(month) + count;
  return `${pad(Math.floor(i / 12), 4)}-${pad((i % 12) + 1)}`;
}

/** Whole months from one month to another; negative if `to` is earlier. */
export const monthsBetween = (from: Month, to: Month): number => monthIndex(to) - monthIndex(from);

/** The given day of a month, or the month's last day if the month is too short. */
export function dateInMonth(month: Month, day: number): ISODate {
  const last = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
  return `${month}-${pad(Math.min(day, last))}`;
}

export function addDays(date: ISODate, days: number): ISODate {
  // Not `assertDate`: records from before that limit must still be read.
  assertReal(date);
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export const daysBetween = (from: ISODate, to: ISODate): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The calendar date at `now` in the household's time zone, not the server's. */
export function todayIn(now: Date, timeZone: string = DEFAULT_TIME_ZONE): ISODate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
