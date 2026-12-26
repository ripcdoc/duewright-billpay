import { addDays, addMonths, assertDate, dateInMonth, dayOf, daysBetween, monthOf, monthsBetween } from './dates.ts';
import type { ISODate, Month } from './dates.ts';

/**
 * When money arrives. A plain number is a bill day once a month.
 * Otherwise two days a month, or every one or two weeks counted from one known payday.
 */
export type PaySchedule = number | { days: [number, number] } | { everyWeeks: 1 | 2; from: ISODate };

/**
 * Names one session: a month like "2030-01" when bills are paid once a month, or the payday like "2030-01-15".
 * Both sort correctly as text, also next to each other, so records from before a change of schedule stay as they are.
 */
export type SessionKey = string;
export const isMonthKey = (key: SessionKey): boolean => key.length === 7;

export type SeveralPaydays = Exclude<PaySchedule, number>;
export const isMonthly = (schedule: PaySchedule): schedule is number => typeof schedule === 'number';

export function assertSchedule(schedule: PaySchedule): void {
  const isDay = (day: number) => Number.isInteger(day) && day >= 1 && day <= 31;
  if (isMonthly(schedule)) {
    if (!isDay(schedule)) throw new RangeError('Enter a day from 1 to 31');
  } else if ('days' in schedule) {
    const [a, b] = schedule.days;
    if (!isDay(a) || !isDay(b)) throw new RangeError('Enter days from 1 to 31');
    // Closer together than this, both can land on the last day of February.
    if (Math.abs(a - b) < 4) throw new RangeError('The two paydays must be at least 4 days apart');
  } else assertDate(schedule.from);
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
export const describePaydays = (schedule: PaySchedule): string =>
  isMonthly(schedule) ? `day ${schedule} of the month`
    : 'days' in schedule ? `the ${[...schedule.days].sort((a, b) => a - b).map(ordinal).join(' and ')}`
      : schedule.everyWeeks === 1 ? 'every week' : 'every two weeks';

export const paydaysPerYear = (schedule: PaySchedule): number =>
  isMonthly(schedule) ? 12 : 'days' in schedule ? 24 : 52 / schedule.everyWeeks;

/** One payday's share of an amount for a whole month. */
export const shareOfMonth = (monthlyCents: number, schedule: PaySchedule): number =>
  Math.round((monthlyCents * 12) / paydaysPerYear(schedule));

/** The last payday on or before a date. */
export function paydayBy(date: ISODate, schedule: SeveralPaydays): ISODate {
  if (!('days' in schedule)) {
    const gap = schedule.everyWeeks * 7;
    return addDays(schedule.from, Math.floor(daysBetween(schedule.from, date) / gap) * gap);
  }
  const month = monthOf(date);
  return [addMonths(month, -1), month].flatMap((m) => schedule.days.map((d) => dateInMonth(m, d))).filter((d) => d <= date).sort().at(-1)!;
}

/** The first payday after a date. */
function paydayAfter(date: ISODate, schedule: SeveralPaydays): ISODate {
  if (!('days' in schedule)) return addDays(paydayBy(date, schedule), schedule.everyWeeks * 7);
  const month = monthOf(date);
  return [month, addMonths(month, 1)].flatMap((m) => schedule.days.map((d) => dateInMonth(m, d))).filter((d) => d > date).sort()[0]!;
}

/** The day a session is meant for. */
export const sessionDay = (key: SessionKey, schedule: PaySchedule): ISODate =>
  isMonthKey(key) ? dateInMonth(key, isMonthly(schedule) ? schedule : 1) : key;

export const sessionAfter = (key: SessionKey, schedule: PaySchedule): SessionKey =>
  isMonthly(schedule) ? addMonths(monthOf(key), 1) : paydayAfter(sessionDay(key, schedule), schedule);
export const sessionBefore = (key: SessionKey, schedule: PaySchedule): SessionKey =>
  isMonthly(schedule) ? addMonths(monthOf(key), -1) : paydayBy(addDays(sessionDay(key, schedule), -1), schedule);

/** How many sessions from one to another. Zero or less when `to` is not later. */
export function sessionsBetween(from: SessionKey, to: SessionKey, schedule: PaySchedule): number {
  if (isMonthly(schedule)) return monthsBetween(monthOf(from), monthOf(to));
  let count = 0;
  for (let at = from; at < to; at = sessionAfter(at, schedule)) count++;
  return count;
}

/** The month whose session pays a bill: the last session on or before its due date. */
export function payingMonth(due: ISODate, billDay: number): Month {
  const month = monthOf(due);
  return dayOf(due) >= dayOf(dateInMonth(month, billDay)) ? month : addMonths(month, -1);
}
/** The session that pays something due on this date: the last one on or before it. */
export const payingSession = (due: ISODate, schedule: PaySchedule): SessionKey =>
  isMonthly(schedule) ? payingMonth(due, schedule) : paydayBy(due, schedule);

/** The first payday of its month. Cards with no due day are paid then. */
export const isFirstOfMonth = (key: SessionKey, schedule: PaySchedule): boolean =>
  isMonthly(schedule) || monthOf(sessionBefore(key, schedule)) !== monthOf(key);

/**
 * The session to do next: the one whose day is nearest, so a session a few days late still
 * belongs to its own month or payday. Never one that is already done.
 */
export function nextSession(today: ISODate, schedule: PaySchedule, completed: readonly SessionKey[]): SessionKey {
  const last = [...completed].sort().at(-1);
  const now = isMonthly(schedule) ? monthOf(today) : paydayBy(today, schedule);
  if (last !== undefined && last >= now) return sessionAfter(last, schedule);
  const next = sessionAfter(now, schedule);
  return daysBetween(today, sessionDay(next, schedule)) < daysBetween(sessionDay(now, schedule), today) ? next : now;
}

export function assertSession(key: SessionKey, schedule: PaySchedule): void {
  const isRight = isMonthly(schedule) ? /^\d{4}-(0[1-9]|1[0-2])$/.test(key) : /^\d{4}-\d{2}-\d{2}$/.test(key) && paydayBy(key, schedule) === key;
  if (!isRight) throw new RangeError(isMonthly(schedule) ? `Not a real month: ${key}` : `Not a payday: ${key}`);
}
