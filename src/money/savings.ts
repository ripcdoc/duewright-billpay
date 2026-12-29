import { assertCents, assertNotNegative, sum } from './cents.ts';
import type { Cents } from './cents.ts';
import type { Bill, Fund } from './model.ts';
import { paydaysPerYear, payingSession, sessionDay, sessionsBetween } from './paydays.ts';
import type { PaySchedule, SessionKey } from './paydays.ts';
import { activeDue, isFrequent, owedFor, isPausedOn } from './schedule.ts';

/** (expected - saved) / sessions left, rounded up to the cent and never below zero. */
export function monthlyAmount(expectedCents: Cents, savedCents: Cents, sessionsLeft: number): Cents {
  assertNotNegative(expectedCents, 'Expected amount');
  assertNotNegative(savedCents, 'Saved amount');
  const missing = Math.max(0, expectedCents - savedCents);
  return sessionsLeft > 0 ? Math.ceil(missing / sessionsLeft) : 0;
}

export type Contribution = {
  billId: string;
  fundId: string;
  accountId: string;
  label: string;
  due: string;
  expectedCents: Cents;
  savedCents: Cents;
  /** Sessions that can still add money, including this one. The session that pays the bill is not counted. */
  sessionsLeft: number;
  amountCents: Cents;
  /** How far this is above an even pace. Above zero means the bill is close or savings are behind. */
  aboveEvenPaceCents: Cents;
};

/** What this session should set aside for one bill, or null if nothing is needed now. */
export function contributionFor(bill: Bill, fund: Fund, session: SessionKey, schedule: PaySchedule): Contribution | null {
  if (!bill.saveAhead || isFrequent(bill)) return null;
  if (isPausedOn(bill.notPaying, sessionDay(session, schedule))) return null;
  const due = activeDue(bill);
  if (due === null) return null;
  if (fund.contributedThrough !== null && fund.contributedThrough >= session) return null;
  const sessionsLeft = sessionsBetween(session, payingSession(due, schedule), schedule);
  if (sessionsLeft <= 0) return null;
  const expectedCents = owedFor(bill);
  const amountCents = monthlyAmount(expectedCents, fund.balanceCents, sessionsLeft);
  if (amountCents === 0) return null;
  const evenPace = Math.ceil(expectedCents / (bill.everyMonths === null ? sessionsLeft : (bill.everyMonths * paydaysPerYear(schedule)) / 12));
  return {
    billId: bill.id, fundId: fund.id, accountId: fund.accountId, label: bill.name, due,
    expectedCents, savedCents: fund.balanceCents, sessionsLeft, amountCents,
    aboveEvenPaceCents: Math.max(0, amountCents - evenPace),
  };
}

export function contributionsFor(bills: Bill[], funds: Fund[], session: SessionKey, schedule: PaySchedule): Contribution[] {
  return bills
    .flatMap((bill) => {
      const fund = funds.find((f) => f.billId === bill.id);
      if (!fund) {
        if (bill.saveAhead) throw new Error(`Save-ahead bill has no savings portion: ${bill.id}`);
        return [];
      }
      return contributionFor(bill, fund, session, schedule) ?? [];
    })
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
}

/** What each later session must save if only `chosenCents` is saved now. */
export function effectOfSavingLess(c: Contribution, chosenCents: Cents) {
  assertNotNegative(chosenCents, 'Chosen amount');
  const later = c.sessionsLeft - 1;
  const saved = c.savedCents + chosenCents;
  return {
    laterMonthlyBeforeCents: monthlyAmount(c.expectedCents, c.savedCents + c.amountCents, later),
    laterMonthlyAfterCents: monthlyAmount(c.expectedCents, saved, later),
    /** Cannot be caught up, because no session is left before the bill is due. */
    unsavedAtDueCents: later > 0 ? 0 : Math.max(0, c.expectedCents - saved),
  };
}

export type Reconciliation = { portionsCents: Cents; realCents: Cents; differenceCents: Cents; matches: boolean };

/** Compares an account's portions with its real balance. A positive difference is unassigned money. */
export function reconcile(funds: Fund[], accountId: string, realCents: Cents): Reconciliation {
  assertCents(realCents, 'Account balance');
  const portionsCents = sum(funds.filter((f) => f.accountId === accountId).map((f) => f.balanceCents));
  const differenceCents = realCents - portionsCents;
  return { portionsCents, realCents, differenceCents, matches: differenceCents === 0 };
}

/** Applies a person's decision about a difference. The changes must explain it exactly. */
export function assignDifference(
  funds: Fund[], accountId: string, realCents: Cents, changes: Record<string, Cents>,
): Fund[] {
  const { differenceCents } = reconcile(funds, accountId, realCents);
  for (const [id, change] of Object.entries(changes)) {
    assertCents(change, 'Change');
    if (!funds.some((f) => f.id === id && f.accountId === accountId)) {
      throw new Error(`No such portion in this account: ${id}`);
    }
  }
  const assigned = sum(Object.values(changes));
  if (assigned !== differenceCents) {
    throw new RangeError(`Changes add up to ${assigned} cents, but the difference is ${differenceCents} cents`);
  }
  return funds.map((f) => {
    const balanceCents = f.balanceCents + (changes[f.id] ?? 0);
    assertNotNegative(balanceCents, `Portion "${f.label}"`);
    return balanceCents === f.balanceCents ? f : { ...f, balanceCents };
  });
}

/** The savings that must keep a home when this account closes. An ended or switched-off bill with nothing saved needs none. */
export function heldFor<F extends Fund>(funds: F[], bills: Array<Pick<Bill, 'id' | 'saveAhead' | 'endDate'>>, accountId: string): F[] {
  return funds.filter((f) => f.accountId === accountId
    && (f.balanceCents > 0 || f.kind !== 'bill' || bills.some((b) => b.id === f.billId && b.saveAhead && b.endDate === null)));
}
