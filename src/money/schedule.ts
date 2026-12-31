import type { Bill, NotPaying } from './model.ts';
import type { Cents } from './cents.ts';
import { addDays, addMonths, dateInMonth, monthOf } from './dates.ts';
import type { ISODate } from './dates.ts';
import { payingSession } from './paydays.ts';
import type { PaySchedule, SessionKey } from './paydays.ts';

type HowOften = Pick<Bill, 'everyMonths'> & Partial<Pick<Bill, 'everyWeeks'>>;
export const isWeekly = (bill: HowOften): boolean => bill.everyWeeks != null;
export const isRepeating = (bill: HowOften): boolean => bill.everyMonths !== null || isWeekly(bill);
/** Comes every month or more often, so there is nothing to save ahead for. */
export const isFrequent = (bill: HowOften): boolean => bill.everyMonths === 1 || isWeekly(bill);
/** How often a repeating bill comes in a year. */
export const timesPerYear = (bill: HowOften): number => (bill.everyWeeks != null ? 52 / bill.everyWeeks : bill.everyMonths !== null ? 12 / bill.everyMonths : 0);

/** The due date after `due`, or null for a one-time bill. */
export function dueAfter(bill: HowOften & Pick<Bill, 'dueDay'>, due: ISODate): ISODate | null {
  if (bill.everyWeeks != null) return addDays(due, bill.everyWeeks * 7);
  if (bill.everyMonths === null) return null;
  return dateInMonth(addMonths(monthOf(due), bill.everyMonths), bill.dueDay);
}

/** Moves a due date forward to the first one on or after `date`. One-time bills keep theirs. */
export function rollForward(bill: Bill, date: ISODate): ISODate | null {
  let due = bill.nextDue;
  while (due !== null && due < date) {
    const next = dueAfter(bill, due);
    // Not later only past the year 9999, which earlier versions let someone enter. Without this it would never end.
    if (next === null || next <= due) return due;
    due = next;
  }
  return due;
}

export const isPausedOn = (choice: NotPaying | null, date: ISODate): boolean =>
  choice?.mode === 'paused' && choice.until !== undefined && date < choice.until;

/**
 * The due date that counts, or null if the bill should stay out of sight.
 * Due dates that pass during a pause are not owed later, so they are stepped over.
 */
export function activeDue(bill: Bill): ISODate | null {
  if (bill.nextDue === null || bill.notPaying?.mode === 'none') return null;
  let due = bill.nextDue as ISODate | null;
  const until = bill.notPaying?.mode === 'paused' ? bill.notPaying.until : undefined;
  if (until !== undefined) {
    due = rollForward(bill, until);
    // A one-time bill has no later date to step to, so it waits until the pause ends.
    if (due !== null && due < until) due = until;
  }
  if (due === null || due < bill.startDate) return null;
  if (bill.endDate !== null && due > bill.endDate) return null;
  return due;
}

/** What will be paid next time, allowing for a choice to pay only part. */
export const amountDue = (bill: Bill): number =>
  bill.notPaying?.mode === 'part' ? bill.notPaying.partCents ?? 0 : bill.expectedCents;

/** What is still owed for this many due dates, after any part payment. A part payment counts only toward the date it was made for. */
export const owedFor = (bill: Bill, dues = 1): Cents =>
  Math.max(0, amountDue(bill) * dues - (activeDue(bill) === bill.nextDue ? bill.partPaidCents : 0));

/** How far an amount may be from the usual one before someone is asked to check it: 15%, and at least $10. */
export const usualRoom = (usualCents: Cents): Cents => Math.max(10_00, Math.floor((usualCents * 15) / 100));
/** True when an amount is far enough from the usual one to be a mistake. Nothing due, or no usual amount yet, is never unusual. */
export const isUnusual = (usualCents: Cents, actualCents: Cents): boolean =>
  usualCents > 0 && actualCents > 0 && Math.abs(actualCents - usualCents) > usualRoom(usualCents);

/** Every due date this session has to deal with, oldest first. More than one if earlier ones were missed. */
export function duesInSession(bill: Bill, session: SessionKey, schedule: PaySchedule): ISODate[] {
  const dues: ISODate[] = [];
  let due = activeDue(bill);
  while (due !== null && payingSession(due, schedule) <= session && (bill.endDate === null || due <= bill.endDate)) {
    dues.push(due);
    due = dueAfter(bill, due);
  }
  return dues;
}

/** Every due date up to and including `last`, oldest first. */
export function duesUntil(bill: Bill, last: ISODate): ISODate[] {
  const dues: ISODate[] = [];
  for (let due = activeDue(bill); due !== null && due <= last && (bill.endDate === null || due <= bill.endDate); due = dueAfter(bill, due)) dues.push(due);
  return dues;
}

/** Due before the next session, or already overdue. */
export function isDueInSession(bill: Bill, session: SessionKey, schedule: PaySchedule): boolean {
  return duesInSession(bill, session, schedule).length > 0;
}

export const billsDueInSession = (bills: Bill[], session: SessionKey, schedule: PaySchedule): Bill[] =>
  bills
    .filter((b) => isDueInSession(b, session, schedule))
    .sort((a, b) => (activeDue(a)! < activeDue(b)! ? -1 : activeDue(a)! > activeDue(b)! ? 1 : 0));
