import type { Bill, NotPaying } from './model.ts';
import type { Cents } from './cents.ts';
import { addMonths, dateInMonth, dayOf, monthOf } from './dates.ts';
import type { ISODate, Month } from './dates.ts';

/** The due date after `due`, or null for a one-time bill. */
export function dueAfter(bill: Pick<Bill, 'everyMonths' | 'dueDay'>, due: ISODate): ISODate | null {
  if (bill.everyMonths === null) return null;
  return dateInMonth(addMonths(monthOf(due), bill.everyMonths), bill.dueDay);
}

/** Moves a due date forward to the first one on or after `date`. One-time bills keep theirs. */
export function rollForward(bill: Bill, date: ISODate): ISODate | null {
  let due = bill.nextDue;
  while (due !== null && due < date) {
    const next = dueAfter(bill, due);
    if (next === null) return due;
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

/** The month whose session pays a bill: the last session on or before its due date. */
export function payingMonth(due: ISODate, billDay: number): Month {
  const month = monthOf(due);
  return dayOf(due) >= dayOf(dateInMonth(month, billDay)) ? month : addMonths(month, -1);
}

/** Every due date this session has to deal with, oldest first. More than one if earlier ones were missed. */
export function duesInSession(bill: Bill, session: Month, billDay: number): ISODate[] {
  const dues: ISODate[] = [];
  let due = activeDue(bill);
  while (due !== null && payingMonth(due, billDay) <= session && (bill.endDate === null || due <= bill.endDate)) {
    dues.push(due);
    due = dueAfter(bill, due);
  }
  return dues;
}

/** Due before the next session, or already overdue. */
export function isDueInSession(bill: Bill, session: Month, billDay: number): boolean {
  return duesInSession(bill, session, billDay).length > 0;
}

export const billsDueInSession = (bills: Bill[], session: Month, billDay: number): Bill[] =>
  bills
    .filter((b) => isDueInSession(b, session, billDay))
    .sort((a, b) => (activeDue(a)! < activeDue(b)! ? -1 : activeDue(a)! > activeDue(b)! ? 1 : 0));
