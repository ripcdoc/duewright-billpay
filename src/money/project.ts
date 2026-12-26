import type { Bill, Fund } from './model.ts';
import { sessionAfter } from './paydays.ts';
import type { PaySchedule, SessionKey } from './paydays.ts';
import { contributionsFor } from './savings.ts';
import { activeDue, owedFor, dueAfter, isDueInSession } from './schedule.ts';

/**
 * Estimates bills and savings at the start of a later session, assuming every session
 * before it pays its bills at the expected amount and saves in full.
 */
export function projectTo(bills: Bill[], funds: Fund[], from: SessionKey, to: SessionKey, schedule: PaySchedule) {
  for (let session = from; session < to; session = sessionAfter(session, schedule)) {
    for (const c of contributionsFor(bills, funds, session, schedule)) {
      funds = funds.map((f) =>
        f.id === c.fundId ? { ...f, balanceCents: f.balanceCents + c.amountCents, contributedThrough: session } : f);
    }
    bills = bills.map((bill) => {
      while (isDueInSession(bill, session, schedule)) {
        const paid = owedFor(bill);
        funds = funds.map((f) => f.billId === bill.id
          ? { ...f, balanceCents: Math.max(0, f.balanceCents - paid), contributedThrough: session } : f);
        bill = { ...bill, nextDue: dueAfter(bill, activeDue(bill)!), partPaidCents: 0 };
      }
      return bill;
    });
  }
  return { bills, funds };
}
