import { addMonths, dateInMonth, daysBetween, monthOf } from './dates.ts';
import type { ISODate, Month } from './dates.ts';
import type { Bill, Fund } from './model.ts';
import { contributionsFor } from './savings.ts';
import { activeDue, owedFor, dueAfter, isDueInSession } from './schedule.ts';

/**
 * The session to do next: the one whose bill day is nearest, so a session a few days late still
 * belongs to its own month. Never one that is already done.
 */
export function nextSession(today: ISODate, billDay: number, completed: readonly Month[]): Month {
  const month = monthOf(today);
  const last = [...completed].sort().at(-1);
  if (last !== undefined && last >= month) return addMonths(last, 1);
  const next = addMonths(month, 1);
  const sinceThisOne = daysBetween(dateInMonth(month, billDay), today);
  return daysBetween(today, dateInMonth(next, billDay)) < sinceThisOne ? next : month;
}

/**
 * Estimates bills and savings at the start of a later session, assuming every session
 * before it pays its bills at the expected amount and saves in full.
 */
export function projectTo(bills: Bill[], funds: Fund[], from: Month, to: Month, billDay: number) {
  for (let month = from; month < to; month = addMonths(month, 1)) {
    for (const c of contributionsFor(bills, funds, month, billDay)) {
      funds = funds.map((f) =>
        f.id === c.fundId ? { ...f, balanceCents: f.balanceCents + c.amountCents, contributedThrough: month } : f);
    }
    bills = bills.map((bill) => {
      while (isDueInSession(bill, month, billDay)) {
        const paid = owedFor(bill);
        funds = funds.map((f) => f.billId === bill.id
          ? { ...f, balanceCents: Math.max(0, f.balanceCents - paid), contributedThrough: month } : f);
        bill = { ...bill, nextDue: dueAfter(bill, activeDue(bill)!), partPaidCents: 0 };
      }
      return bill;
    });
  }
  return { bills, funds };
}
