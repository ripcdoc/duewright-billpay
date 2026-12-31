import { assertNotNegative, sum } from './cents.ts';
import type { Cents } from './cents.ts';
import { assertDate } from './dates.ts';
import type { ISODate } from './dates.ts';
import type { Bill, Fund, FundKind, Household, NotPaying, Payment } from './model.ts';
import { activeDue, amountDue, dueAfter, owedFor, rollForward } from './schedule.ts';

const find = <T extends { id: string }>(items: T[], id: string, what: string): T => {
  const item = items.find((i) => i.id === id);
  if (!item) throw new Error(`${what} not found: ${id}`);
  return item;
};
const replace = <T extends { id: string }>(items: T[], item: T): T[] => items.map((i) => (i.id === item.id ? item : i));

export type BillPaymentInput = {
  paymentId: string;
  billId: string;
  /** null when a bill is paid between sessions. */
  sessionId: string | null;
  amountCents: Cents;
  /** How many missed and current due dates this one payment covers. Usually 1. */
  duesCovered?: number;
  /** The payment is less than the bill, and the rest is still owed. Without this, the dates covered are closed whatever was paid. */
  restOwed?: boolean;
  /** All of it was paid from somewhere else, so its savings stay. */
  keepSavings?: boolean;
  paidOn: ISODate;
  paidBy: string;
};

/** Records a bill payment, uses its savings first, and moves it to its next due date. */
export function recordBillPayment(home: Household, input: BillPaymentInput) {
  assertNotNegative(input.amountCents, 'Payment');
  assertDate(input.paidOn);
  const bill = find(home.bills, input.billId, 'Bill');
  const session = input.sessionId === null ? null : find(home.sessions, input.sessionId, 'Session');
  if (session && session.status !== 'active') throw new Error('This session is already completed');
  const due = activeDue(bill);
  if (due === null) throw new Error(`Nothing is due for ${bill.name}`);
  const covered = input.duesCovered ?? 1;
  let nextDue: ISODate | null = due;
  let partPaidCents = 0;
  if (input.restOwed) {
    // Oldest date first. What does not fill a whole date stays noted against it.
    const each = amountDue(bill);
    let toward = each * covered - owedFor(bill, covered) + input.amountCents;
    let filled = 0;
    for (; filled < covered && nextDue !== null && toward >= each; filled++) {
      nextDue = dueAfter(bill, nextDue);
      toward -= each;
    }
    if (filled < covered && nextDue !== null) partPaidCents = toward;
  } else {
    for (let i = 0; i < covered && nextDue !== null; i++) nextDue = dueAfter(bill, nextDue);
  }

  const fund = home.funds.find((f) => f.billId === bill.id);
  const fromFundCents = input.keepSavings ? 0 : Math.min(fund?.balanceCents ?? 0, input.amountCents);
  const payment: Payment = {
    id: input.paymentId, billId: bill.id, sessionId: session?.id ?? null, label: bill.name,
    amountCents: input.amountCents, fromFundCents, fundId: fund?.id ?? null,
    paidOn: input.paidOn, paidBy: input.paidBy, cleared: false,
  };
  const household: Household = {
    ...home,
    bills: replace(home.bills, { ...bill, nextDue, partPaidCents }),
    // Saving for the next due date starts at the next session, not in the one that just paid.
    funds: fund
      ? replace(home.funds, { ...fund, balanceCents: fund.balanceCents - fromFundCents, contributedThrough: session?.month ?? fund.contributedThrough })
      : home.funds,
    payments: [...home.payments, payment],
  };
  return { household, payment, askToUpdateExpected: !input.restOwed && input.amountCents !== owedFor(bill, covered) };
}

/** Records a transfer into a bill's savings for this session. */
export function recordContribution(home: Household, fundId: string, sessionId: string, amountCents: Cents): Household {
  assertNotNegative(amountCents, 'Contribution');
  const fund = find(home.funds, fundId, 'Portion');
  const { month } = find(home.sessions, sessionId, 'Session');
  if (fund.contributedThrough === month) {
    throw new Error(`This month's savings for ${fund.label} are already recorded`);
  }
  return {
    ...home,
    funds: replace(home.funds, { ...fund, balanceCents: fund.balanceCents + amountCents,
      // An earlier session can be finished after a later one.
      contributedThrough: fund.contributedThrough !== null && fund.contributedThrough > month ? fund.contributedThrough : month }),
  };
}

export type SourceKind = 'unexpected' | 'checking' | 'living' | 'emergency';

export type Source = {
  kind: SourceKind;
  availableCents: Cents;
  /** What is left there afterwards. Below zero means it does not cover the expense. */
  remainingCents: Cents;
  coversIt: boolean;
};

/** What each source really has, after protecting money that is already spoken for. */
export function sourcesFor(input: {
  amountCents: Cents;
  checkingCents: Cents;
  unclearedCents: Cents;
  /** Bills and set-asides from this month that are not paid yet. */
  unpaidCents: Cents;
  livingCents: Cents;
  funds: Fund[];
}): Source[] {
  assertNotNegative(input.amountCents, 'Amount');
  const afterProtected = Math.max(0, input.checkingCents - input.unclearedCents - input.unpaidCents);
  const living = Math.min(input.livingCents, afterProtected);
  const inFund = (kind: FundKind) => sum(input.funds.filter((f) => f.kind === kind).map((f) => f.balanceCents));
  const available: Array<[SourceKind, Cents]> = [
    ['unexpected', inFund('unexpected')],
    ['checking', afterProtected - living],
    ['living', living],
    ['emergency', inFund('emergency')],
  ];
  return available.map(([kind, availableCents]) => {
    const remainingCents = availableCents - input.amountCents;
    return { kind, availableCents, remainingCents, coversIt: remainingCents >= 0 };
  });
}

/** Records a one-off between sessions. Sessions and existing payments are left exactly as they are. */
export function recordOneOff(home: Household, input: {
  paymentId: string;
  label: string;
  amountCents: Cents;
  source: SourceKind;
  paidOn: ISODate;
  paidBy: string;
}): Household {
  assertNotNegative(input.amountCents, 'Payment');
  assertDate(input.paidOn);
  const fromFund = input.source === 'unexpected' || input.source === 'emergency';
  const fund = fromFund ? home.funds.find((f) => f.kind === input.source) : undefined;
  if (fromFund && (!fund || fund.balanceCents < input.amountCents)) {
    throw new RangeError('That source does not have enough money');
  }
  return {
    ...home,
    funds: fund ? replace(home.funds, { ...fund, balanceCents: fund.balanceCents - input.amountCents }) : home.funds,
    payments: [...home.payments, {
      id: input.paymentId, billId: null, sessionId: null, label: input.label,
      amountCents: input.amountCents, fromFundCents: fund ? input.amountCents : 0, fundId: fund?.id ?? null,
      paidOn: input.paidOn, paidBy: input.paidBy, cleared: false,
    }],
  };
}

/** Marks due dates up to `upTo` as dealt with outside the app, without recording a payment. */
export function markPaidOutside(bill: Bill, upTo: ISODate): Bill {
  assertDate(upTo);
  let due = activeDue(bill);
  if (due === null || due > upTo) throw new Error(`Nothing is due for ${bill.name} by then`);
  while (due !== null && due <= upTo) {
    const next = dueAfter(bill, due);
    if (next !== null && next <= due) throw new Error('That date is too far away');
    due = next;
  }
  return { ...bill, nextDue: due, partPaidCents: 0 };
}

/** Ends a bill and keeps its history. Money saved for it must be given somewhere to go. */
export function retireBill(home: Household, billId: string, endDate: ISODate, moveSavingsTo?: string) {
  assertDate(endDate);
  const bill = find(home.bills, billId, 'Bill');
  const fund = home.funds.find((f) => f.billId === billId);
  const savedCents = fund?.balanceCents ?? 0;
  let funds = home.funds;
  let transferNeeded = false;
  if (fund && savedCents > 0) {
    if (moveSavingsTo === undefined) throw new Error(`Choose where the money saved for ${bill.name} should go`);
    if (moveSavingsTo === fund.id) throw new Error('Choose a different portion for the saved money');
    const target = find(home.funds, moveSavingsTo, 'Portion');
    transferNeeded = target.accountId !== fund.accountId;
    funds = replace(funds, { ...fund, balanceCents: 0 });
    funds = replace(funds, { ...target, balanceCents: target.balanceCents + savedCents });
  }
  const household: Household = { ...home, funds, bills: replace(home.bills, { ...bill, endDate }) };
  return { household, movedCents: savedCents, transferNeeded };
}

export function setNotPaying(bill: Bill, choice: NotPaying): Bill {
  if (choice.mode === 'part') {
    if (choice.partCents === undefined) throw new Error('Enter the amount that will be paid');
    assertNotNegative(choice.partCents, 'Part payment');
  }
  if (choice.mode === 'paused') {
    if (choice.until === undefined) throw new Error('Enter the date the pause ends');
    assertDate(choice.until);
  }
  return { ...bill, notPaying: choice };
}

/** Switches a bill back on. Due dates that passed meanwhile were a choice, so they are not overdue. */
export function resumePaying(bill: Bill, today: ISODate): Bill {
  const skippedDates = bill.notPaying?.mode === 'none' || bill.notPaying?.mode === 'paused';
  const nextDue = skippedDates ? rollForward(bill, today) : bill.nextDue;
  return { ...bill, notPaying: null, nextDue, partPaidCents: nextDue === bill.nextDue ? bill.partPaidCents : 0 };
}
