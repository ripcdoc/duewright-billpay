import { amountDue, assertDate, dueAfter, formatMoney, wholeMinimum } from '../money/index.ts';
import type { Cents, ISODate, SessionKey } from '../money/index.ts';
import type { Person } from './auth.ts';
import type { Db } from './db.ts';
import { orUserError, UserError } from './errors.ts';
import type { FinishedMonth } from './report.ts';
import { audit, billAccount, moveFundMoney, paidFromOf, PLACE_JOINS, PLACES, readAccounts, readBills, readCards, readFunds, takeFromFund, todayFor } from './store.ts';

type Pair<T> = [before: T, after: T];
/** What recording one payment changed. Saved with it, so taking it back undoes that and nothing that was corrected since. */
export type Changed = {
  due?: Pair<ISODate | null>;
  part?: Pair<Cents>;
  /** How much lower the balance of a card or debt became, and a card's statement. */
  owedCents?: Cents;
  statementCents?: Cents;
  contributedThrough?: Pair<SessionKey | null>;
  /** Taken from the living money of an open session. */
  living?: { sessionId: string; cents: Cents };
};
type PaymentRow = {
  id: string; bill_id: string | null; card_id: string | null; session_id: string | null; label: string; due_date: ISODate | null; amount_cents: Cents;
  from_fund_cents: Cents; fund_id: string | null; source: string; account_id: string | null; changed: string | null; rowid: number;
};

/** Payments recorded before 0.17 did not note what they changed. This works out what it can. */
function changedBy(db: Db, p: PaymentRow): Changed {
  if (p.changed !== null) return JSON.parse(p.changed) as Changed;
  const lowered = { owedCents: p.amount_cents, statementCents: p.amount_cents };
  const bill = p.bill_id === null ? undefined : readBills(db).find((b) => b.id === p.bill_id);
  if (!bill || p.due_date === null) return lowered;
  const after = dueAfter(bill, p.due_date);
  const isLast = !db.prepare('SELECT 1 FROM payments WHERE bill_id = ? AND rowid > ?').get(bill.id, p.rowid);
  return { ...lowered, ...(isLast && { due: [p.due_date, after], part: [0, 0] }) };
}

/** The due date and part payment as they were before, unless someone has changed the date since. */
function dateBefore(now: { nextDue: ISODate | null; partPaidCents?: Cents }, { due, part }: Changed) {
  const paid = now.partPaidCents ?? 0;
  if (!due || !part || now.nextDue !== due[1]) return { nextDue: now.nextDue, partPaidCents: paid };
  return due[0] === due[1] ? { nextDue: due[0], partPaidCents: Math.max(0, paid - (part[1] - part[0])) } : { nextDue: due[0], partPaidCents: part[0] };
}

/** Undoes one payment and deletes it. Everything else, even what was corrected after it, stays. */
export function reversePayment(db: Db, me: Person, paymentId: string, reason: string, sessionId: string | null = null): void {
  const p = db.prepare('SELECT rowid, * FROM payments WHERE id = ?').get(paymentId) as PaymentRow;
  const changed = changedBy(db, p);
  if (p.card_id !== null) {
    const card = readCards(db).find((c) => c.id === p.card_id)!;
    const { nextDue, partPaidCents } = dateBefore(card, changed);
    db.prepare('UPDATE cards SET balance_cents = balance_cents + ?, statement_cents = statement_cents + ?, next_due = ?, part_paid_cents = ? WHERE id = ?')
      .run(changed.owedCents ?? 0, changed.statementCents ?? 0, nextDue, partPaidCents, card.id);
  }
  if (p.bill_id !== null) {
    const bill = readBills(db).find((b) => b.id === p.bill_id)!;
    const { nextDue, partPaidCents } = dateBefore(bill, changed);
    db.prepare('UPDATE bills SET balance_cents = balance_cents + ?, next_due = ?, part_paid_cents = ? WHERE id = ?').run(changed.owedCents ?? 0, nextDue, partPaidCents, bill.id);
  }
  db.prepare('UPDATE fund_movements SET payment_id = NULL WHERE payment_id = ?').run(p.id);
  const funds = readFunds(db);
  const saved = changed.contributedThrough;
  moveFundMoney(db, funds, funds.map((f) => ({
    ...f, balanceCents: f.balanceCents + (f.id === p.fund_id ? p.from_fund_cents : 0),
    contributedThrough: saved && f.billId !== null && f.billId === p.bill_id && f.contributedThrough === saved[1] ? saved[0] : f.contributedThrough,
  })), reason, me, { sessionId });
  if (changed.living) {
    const row = db.prepare("SELECT progress FROM sessions WHERE id = ? AND status = 'active'").get(changed.living.sessionId) as { progress: string } | undefined;
    if (row) {
      const progress = JSON.parse(row.progress) as { livingSpentCents?: Cents };
      progress.livingSpentCents = Math.max(0, (progress.livingSpentCents ?? 0) - changed.living.cents);
      db.prepare('UPDATE sessions SET progress = ? WHERE id = ?').run(JSON.stringify(progress), changed.living.sessionId);
    }
  }
  db.prepare('DELETE FROM payments WHERE id = ?').run(p.id);
}

function find(db: Db, id: string): PaymentRow {
  const p = db.prepare('SELECT rowid, * FROM payments WHERE id = ?').get(id) as PaymentRow | undefined;
  if (!p) throw new UserError('That payment was not found. It may have been removed already.', 404);
  return p;
}
/** An open session has already worked out what is left from the payments there are. */
function checkNoPlan(db: Db): void {
  const row = db.prepare("SELECT progress FROM sessions WHERE status = 'active'").get() as { progress: string } | undefined;
  if (row && JSON.parse(row.progress).plan) {
    throw new UserError('A bill session is open and has already counted this. If the payment is on its list, press "Take this back" there. Otherwise finish the session first.', 409);
  }
}
/** Whether a later part completed or added to the same due date. */
const hasLaterPart = (db: Db, p: PaymentRow, due: ISODate | null) =>
  (db.prepare('SELECT changed FROM payments WHERE (bill_id = ? OR card_id = ?) AND rowid > ? AND changed IS NOT NULL').all(p.bill_id, p.card_id, p.rowid) as Array<{ changed: string }>)
    .some((x) => (JSON.parse(x.changed) as Changed).due?.[0] === due);

/** Removes a payment that was recorded by mistake, outside a session or in a finished one. */
export function removePayment(db: Db, me: Person, id: string): void {
  const p = find(db, id);
  checkNoPlan(db);
  const { due, part } = changedBy(db, p);
  if (due?.[0] && due[0] === due[1] && part?.[0] !== part?.[1] && hasLaterPart(db, p, due[0])) {
    throw new UserError(`"${p.label}" was paid in parts. Remove the later payment first.`, 409);
  }
  reversePayment(db, me, id, `Removed the payment for "${p.label}"`);
  if (p.session_id !== null) noteInReport(db, p);
  audit(db, me, 'payment_removed', `Removed the ${formatMoney(p.amount_cents)} payment for "${p.label}"`);
}

/** A finished session's report must not go on saying that something was paid. */
function noteInReport(db: Db, p: PaymentRow): void {
  if (db.prepare('SELECT 1 FROM payments WHERE session_id = ? AND (bill_id = ? OR card_id = ?)').get(p.session_id, p.bill_id, p.card_id)) return;
  const row = db.prepare('SELECT progress FROM sessions WHERE id = ?').get(p.session_id) as { progress: string };
  const progress = JSON.parse(row.progress) as { finished?: FinishedMonth };
  const item = progress.finished?.items.find((i) => i.key === (p.bill_id ? `bill:${p.bill_id}` : `card:${p.card_id}`));
  if (!item) return;
  item.status = 'skipped';
  item.reason = `The payment was removed on ${todayFor(db)}`;
  db.prepare('UPDATE sessions SET progress = ? WHERE id = ?').run(JSON.stringify(progress), p.session_id);
}

export type FixInput = { amountCents: Cents; paidOn: ISODate; payerId: string; confirmation: string | null; paidFrom?: string };
/** Corrects what was typed for a payment. Balances move by the difference. A due date that has moved on stays there. */
export function fixPayment(db: Db, me: Person, id: string, input: FixInput): void {
  const p = find(db, id);
  orUserError(() => assertDate(input.paidOn));
  if (input.paidOn > todayFor(db)) throw new UserError('The payment date cannot be in the future');
  if (!db.prepare('SELECT 1 FROM people WHERE id = ?').get(input.payerId)) throw new UserError('That person was not found', 404);
  const by = input.amountCents - p.amount_cents;
  if (by !== 0) {
    checkNoPlan(db);
    changeAmount(db, me, p, input.amountCents);
  }
  const moved = input.paidFrom !== undefined && input.paidFrom !== paidFromKey(db, id);
  if (moved) {
    checkNoPlan(db);
    changePaidFrom(db, me, find(db, id), input.paidOn, input.paidFrom!);
  }
  db.prepare('UPDATE payments SET paid_on = ?, paid_by = ?, confirmation = ? WHERE id = ?').run(input.paidOn, input.payerId, input.confirmation, id);
  audit(db, me, 'payment_corrected', `Corrected the payment for "${p.label}"${by === 0 ? '' : ` from ${formatMoney(p.amount_cents)} to ${formatMoney(input.amountCents)}`}${moved ? ', and where it was paid from' : ''}`);
}

/** The same words as `paidFromOf` takes. `mixed` is savings and an account together. null when nobody has said which account usually pays. */
export const PAID_FROM = `CASE WHEN p.from_fund_cents > 0 AND p.from_fund_cents < p.amount_cents THEN 'mixed' WHEN p.from_fund_cents > 0 THEN 'fund:' || p.fund_id
  WHEN p.source = 'other' THEN 'untracked' ELSE 'account:' || coalesce(p.account_id, @billsFrom) END`;
const paidFromKey = (db: Db, id: string) =>
  (db.prepare(`SELECT ${PAID_FROM} AS key FROM payments p WHERE id = @id`).get({ id, billsFrom: billAccount(db)?.id ?? null }) as { key: string | null }).key;

/** Puts back what the payment took from where it was said to come from, and takes it from the right place. */
function changePaidFrom(db: Db, me: Person, p: PaymentRow, paidOn: ISODate, key: string): void {
  const to = paidFromOf(db, key);
  const funds = readFunds(db);
  const back = funds.map((f) => (f.id === p.fund_id ? { ...f, balanceCents: f.balanceCents + p.from_fund_cents } : f));
  const after = to.fund ? takeFromFund(back, to.fund, p.amount_cents) : back;
  moveFundMoney(db, funds, after, `Corrected where "${p.label}" was paid from`, me, { paymentId: p.id });
  const isOneOff = p.bill_id === null && p.card_id === null;
  const source = isOneOff && (to.fund?.kind === 'emergency' || to.fund?.kind === 'unexpected') ? to.fund.kind : to.source;
  const balanceOn = readAccounts(db).find((a) => a.id === to.accountId)?.balanceOn ?? null;
  // A balance entered on a later day already has it taken off.
  db.prepare('UPDATE payments SET from_fund_cents = ?, fund_id = ?, from_account_id = ?, source = ?, account_id = ?, in_balance = ? WHERE id = ?')
    .run(to.fund ? p.amount_cents : 0, to.fund?.id ?? null, to.fund && p.amount_cents > 0 ? to.fund.accountId : null, source, to.accountId, Number(balanceOn !== null && paidOn < balanceOn), p.id);
}

function changeAmount(db: Db, me: Person, p: PaymentRow, amountCents: Cents): void {
  const changed = changedBy(db, p);
  const by = amountCents - p.amount_cents;
  /** Balances never went below zero, so the same is worked out again from what they were. */
  const lower = (now: Cents | null, lowered = 0) => {
    if (now === null) return { now, lowered };
    const again = Math.min(now + lowered, amountCents);
    return { now: now + lowered - again, lowered: again };
  };
  const next: Changed = { ...changed };
  const card = p.card_id === null ? undefined : readCards(db).find((c) => c.id === p.card_id);
  const bill = p.bill_id === null ? undefined : readBills(db).find((b) => b.id === p.bill_id);
  const owner = card ?? bill;
  if (owner && changed.due && changed.part && changed.due[0] === changed.due[1] && changed.part[0] !== changed.part[1]) {
    const part = changed.part[0] + amountCents;
    const whole = card ? wholeMinimum(card) : amountDue(bill!);
    // Only while that date is still open.
    if (owner.nextDue === changed.due[1] && owner.partPaidCents) {
      const paid = owner.partPaidCents + by;
      if (paid >= whole) throw new UserError('That covers all of it. Remove this payment, then record it again with the right amount.', 409);
      db.prepare(`UPDATE ${card ? 'cards' : 'bills'} SET part_paid_cents = ? WHERE id = ?`).run(Math.max(0, paid), owner.id);
    }
    next.part = [changed.part[0], part];
  }
  if (card) {
    const [owed, statement] = [lower(card.balanceCents, changed.owedCents), lower(card.statementCents ?? null, changed.statementCents)];
    db.prepare('UPDATE cards SET balance_cents = ?, statement_cents = ? WHERE id = ?').run(owed.now, statement.now, card.id);
    next.owedCents = owed.lowered;
    next.statementCents = statement.lowered;
  }
  if (bill) {
    const owed = lower(bill.balanceCents, changed.owedCents);
    db.prepare('UPDATE bills SET balance_cents = ? WHERE id = ?').run(owed.now, bill.id);
    next.owedCents = owed.lowered;
  }

  const funds = readFunds(db);
  const fund = funds.find((f) => f.id === p.fund_id);
  /** Someone chose this savings item, so all of it must come from there. */
  const isChosen = fund !== undefined && p.from_fund_cents > 0 && (fund.billId === null || fund.billId !== p.bill_id);
  // Savings are used first. If some of it came from checking, there were none left.
  const more = fund && p.from_fund_cents === p.amount_cents ? Math.min(fund.balanceCents, Math.max(0, by)) : 0;
  if (isChosen && by > more) throw new UserError('That savings item does not have enough money');
  const fromFund = by > 0 ? p.from_fund_cents + more : Math.min(p.from_fund_cents, amountCents);
  if (fund) {
    moveFundMoney(db, funds, funds.map((f) => (f === fund ? { ...f, balanceCents: f.balanceCents + p.from_fund_cents - fromFund } : f)),
      `Corrected the payment for "${p.label}"`, me, { paymentId: p.id });
  }
  const source = bill && p.source !== 'other' ? (fromFund > 0 && fromFund === amountCents ? 'savings' : 'checking') : p.source;
  if (changed.living) next.living = { ...changed.living, cents: Math.min(changed.living.cents, amountCents) };
  db.prepare('UPDATE payments SET amount_cents = ?, from_fund_cents = ?, source = ?, changed = ? WHERE id = ?').run(amountCents, fromFund, source, JSON.stringify(next), p.id);
}

/** Every payment, newest first. Kept out of app.ts because GitHub seems to raise a new alert for a route each time a query written inside it changes. */
export const readPayments = (db: Db) => db.prepare(`SELECT p.id, CASE WHEN p.bill_id IS NOT NULL THEN 'bill:' || p.bill_id WHEN p.card_id IS NOT NULL THEN 'card:' || p.card_id END AS key, p.label, p.amount_cents AS amountCents, p.paid_on AS paidOn, who.name AS paidBy, ${PLACES}, p.confirmation,
    p.note, p.cleared, p.paid_by AS payerId, coalesce(s.status = 'active', 0) AS inOpenSession, s.month, ${PAID_FROM} AS paidFrom FROM payments p JOIN people who ON who.id = p.paid_by ${PLACE_JOINS} LEFT JOIN sessions s ON s.id = p.session_id ORDER BY p.paid_on DESC, p.rowid DESC`).all({ billsFrom: billAccount(db)?.id ?? null });
