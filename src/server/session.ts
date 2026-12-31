import { randomUUID } from 'node:crypto';
import {
  activeCardDue, activeDue, allocate, assertDate, assertSession, cardAfterPayment, cardMinimum, duesInSession, effectivePlan, isMonthly, isPausedOn, isWeekly, formatMoney, liveTransfers, owedFor, payingSession, planForSession, recordBillPayment, recordContribution, recordOneOff,
  sessionAfter, sessionBefore, sessionDay, sessionMoney, sessionPlanFrom, stillOwed, sum,
} from '../money/index.ts';
import type { Cents, Household, ISODate, Outcome, PaySchedule, PlanSettings, SessionItem, SessionKey, SessionPlan, SessionTransfer, SourceKind } from '../money/index.ts';
import type { Person } from './auth.ts';
import { reversePayment } from './corrections.ts';
import type { Changed } from './corrections.ts';
import type { Db } from './db.ts';
import { orUserError, UserError } from './errors.ts';
import { audit, billAccount, checkingEntered, endSnooze, moveFundMoney, paycheckOf, readAccounts, readBills, readCards, readCardOrder, readFunds, readPlans, paidFromOf, recordTransfer, refreshCardDue, scheduleOf, setCleared, snooze, takeFromFund, todayFor, unclearedForBills } from './store.ts';
import type { Account, BillRecord, CardRecord } from './store.ts';
import type { FinishedMonth } from './report.ts';

/** How things were before a payment in a session begun before 0.17. Payments now note what they changed themselves. */
type Before = { nextDue: ISODate | null; owedCents: Cents | null; contributedThrough: SessionKey | null; cardCents: Cents | null; statementCents?: Cents | null; partPaidCents?: Cents };
/** Saved after every step, so a session can stop and carry on later. */
type Progress = {
  payerId: string;
  step: string;
  checkingCents: Cents | null;
  /** Emergency money to count on top of the checking balance that was entered. */
  addedCents: Cents;
  /** All the emergency money taken for this session, also when the checking balance now includes it. Missing in sessions begun before 0.17. */
  emergencyCents?: Cents;
  /** One-offs paid from living money since the first plan was agreed. */
  livingSpentCents?: Cents;
  plan: SessionPlan | null;
  planId: string | null;
  transfers: Record<string, 'done' | 'skipped'>;
  otherSpentCents: Cents;
  before?: Record<string, Before>;
  /** Bills and cards where the last payment left some still owed, or other dates to pay. Missing in sessions begun before 0.16. */
  part?: string[];
  /** Kept for the printed report. */
  finished?: FinishedMonth;
};
type SessionRow = { id: string; month: SessionKey; startedBy: string; progress: Progress };

export type SessionState = {
  id: string; month: SessionKey; startedBy: string; payer: Person; step: string; checkingCents: Cents | null; addedCents: Cents;
  emergencyCents: Cents; livingSpentCents: Cents;
  /** null until this month's plan is agreed. The dates, and what is suggested, follow a bill or card that was changed since. */
  items: Array<SessionItem & Outcome & { reason: string | null; suggestedCents: Cents }> | null;
  transfers: Array<SessionTransfer & { accountName: string; status: 'pending' | 'done' | 'skipped' }>;
  /** Unpaid bills due in this session that joined it after the plan was agreed, so they are not in `items`. */
  added: Array<{ billId: string; label: string; due: ISODate; cents: Cents }>;
  planId: string | null;
  livingCents: Cents;
  /** Left in checking for later paydays. */
  heldCents: Cents;
  /** Set aside, with no savings item to put it in. Also left in checking. */
  noPlaceCents: Cents;
  leftCents: Cents;
  /** Unpaid bills, and later paydays, that no money is kept for. They come before extra card payments. */
  heldBackCents: Cents;
  /** Nothing is recorded yet, so the plan can still change or the session can be dropped. */
  canChangePlan: boolean;
};

function activeRow(db: Db): SessionRow | null {
  const r = db.prepare(`SELECT s.id, s.month, p.name AS startedBy, s.progress FROM sessions s JOIN people p ON p.id = s.started_by
    WHERE s.status = 'active'`).get() as (Omit<SessionRow, 'progress'> & { progress: string }) | undefined;
  return r ? { ...r, progress: JSON.parse(r.progress) } : null;
}
function active(db: Db): SessionRow {
  const row = activeRow(db);
  if (!row) throw new UserError('No bill session is open. It may have been finished on another device.', 409);
  return row;
}
const saveProgress = (db: Db, row: SessionRow) => db.prepare('UPDATE sessions SET progress = ? WHERE id = ?').run(JSON.stringify(row.progress), row.id);

type PaidRow = { bill_id: string | null; card_id: string | null; amount_cents: number; from_fund_cents: number; source: string; account_id: string | null };
function outcomesOf(db: Db, row: SessionRow, bills: BillRecord[], cards: CardRecord[]) {
  const schedule = scheduleOf(db);
  const stillDue = (id: string) => bills.some((b) => b.id === id && duesInSession(b, row.month, schedule).length > 0)
    || cards.some((c) => c.id === id && (c.partPaidCents ?? 0) > 0 && c.balanceCents > 0 && c.notPaying?.mode !== 'none');
  const usual = billAccount(db)?.id ?? null;
  const funds = readFunds(db);
  const outcomes: Record<string, Outcome> = {};
  const reasons: Record<string, string> = {};
  const keyOf = (r: { bill_id: string | null; card_id: string | null }) => (r.bill_id ? `bill:${r.bill_id}` : `card:${r.card_id}`);
  for (const p of db.prepare('SELECT * FROM payments WHERE session_id = ?').all(row.id) as PaidRow[]) {
    const key = keyOf(p);
    const { paidCents, fromCheckingCents } = outcomes[key] ?? { paidCents: 0, fromCheckingCents: 0 };
    outcomes[key] = {
      // A bill can also be due again because its date was changed after the payment.
      status: (p.bill_id !== null || row.progress.part?.includes(key)) && stillDue((p.bill_id ?? p.card_id)!) ? 'part' : 'paid',
      paidCents: paidCents + p.amount_cents, fromCheckingCents: fromCheckingCents + (p.source === 'other' || (p.account_id ?? usual) !== usual ? 0 : p.amount_cents - p.from_fund_cents),
    };
  }
  for (const b of bills) {
    const o = outcomes[`bill:${b.id}`];
    if (o?.status === 'part') o.openCents = stillOwed([b], funds, row.month, schedule);
  }
  for (const s of db.prepare('SELECT * FROM skips WHERE session_id = ?').all(row.id) as Array<PaidRow & { reason: string }>) {
    outcomes[keyOf(s)] = { status: 'skipped', paidCents: 0, fromCheckingCents: 0 };
    reasons[keyOf(s)] = s.reason;
  }
  for (const item of row.progress.plan?.items ?? []) {
    if (outcomes[item.key]) continue;
    const now = item.kind === 'bill' ? bills.find((b) => b.id === item.refId) : cards.find((c) => c.id === item.refId);
    // A pause drops an item only while it hides what is due. One that has ended, or ends before the due date, does not.
    const paused = now?.notPaying?.mode === 'paused'
      && (item.kind === 'bill' ? !stillDue(item.refId) : isPausedOn(now.notPaying, sessionDay(row.month, schedule)));
    const dropped = !now || now.endDate !== null || now.notPaying?.mode === 'none' || paused;
    const notDue = item.kind === 'bill' ? item.dues.length > 0 && !stillDue(item.refId) : (now as CardRecord | undefined)?.balanceCents === 0;
    outcomes[item.key] = { status: dropped ? 'notPaying' : notDue ? 'notDue' : 'pending', paidCents: 0, fromCheckingCents: 0 };
  }
  for (const item of row.progress.plan?.items ?? []) {
    const o = outcomes[item.key]!;
    if (o.status !== 'pending' && o.status !== 'skipped') continue;
    const bill = item.kind === 'bill' ? bills.find((b) => b.id === item.refId) : undefined;
    const card = item.kind === 'card' && !item.extraOnly ? cards.find((c) => c.id === item.refId) : undefined;
    if (bill && item.dues.length > 0) o.needCents = stillOwed([bill], funds, row.month, schedule);
    if (card) o.needCents = cardMinimum(card);
  }
  return { outcomes, reasons };
}
/** Bills due in this session that the agreed plan did not know about. */
function addedTo(plan: SessionPlan, month: SessionKey, bills: BillRecord[], schedule: PaySchedule): Array<{ bill: BillRecord; dues: ISODate[] }> {
  return bills.filter((b) => !plan.items.some((i) => i.key === `bill:${b.id}`)).map((bill) => ({ bill, dues: duesInSession(bill, month, schedule) })).filter((x) => x.dues.length > 0);
}
/** A plan's transfers as they are now. */
const transfersOf = (db: Db, row: SessionRow, bills: BillRecord[]) =>
  (row.progress.plan ? liveTransfers(row.progress.plan, (id) => row.progress.transfers[id] === 'done', bills, readFunds(db), sessionDay(row.month, scheduleOf(db))) : []);
const nothingRecorded = (db: Db, row: SessionRow) =>
  Object.values(row.progress.transfers).every((t) => t !== 'done')
  && !db.prepare('SELECT 1 FROM payments WHERE session_id = ? UNION ALL SELECT 1 FROM skips WHERE session_id = ?').get(row.id, row.id);

export function readSession(db: Db, bills: BillRecord[], cards: CardRecord[], accounts: Account[]): SessionState | null {
  const row = activeRow(db);
  if (!row) return null;
  const { plan, ...p } = row.progress;
  const payer = db.prepare('SELECT id, name FROM people WHERE id = ?').get(p.payerId) as Person;
  const base = {
    id: row.id, month: row.month, startedBy: row.startedBy, payer, step: p.step, checkingCents: p.checkingCents, addedCents: p.addedCents,
    emergencyCents: p.emergencyCents ?? p.addedCents, livingSpentCents: p.livingSpentCents ?? 0,
    planId: p.planId, canChangePlan: nothingRecorded(db, row),
  };
  if (!plan) return { ...base, items: null, transfers: [], added: [], livingCents: 0, heldCents: 0, noPlaceCents: 0, leftCents: 0, heldBackCents: 0 };
  const { outcomes, reasons } = outcomesOf(db, row, bills, cards);
  const live = transfersOf(db, row, bills);
  const schedule = scheduleOf(db);
  const funds = readFunds(db);
  const added = addedTo(plan, row.month, bills, schedule);
  const { leftCents, heldBackCents, suggested } = sessionMoney({
    plan: { ...plan, transfers: live }, outcomes, cards, otherSpentCents: p.otherSpentCents, addedCents: stillOwed(added.map((a) => a.bill), funds, row.month, schedule), transfersSkipped: Object.keys(p.transfers).filter((a) => p.transfers[a] === 'skipped'),
  });
  /** An unpaid bill as it is now: its dates, and what to pay. */
  const asItIs = (i: SessionItem) => {
    const bill = i.kind === 'bill' && i.dues.length > 0 && outcomes[i.key]!.status === 'pending' ? bills.find((b) => b.id === i.refId) : undefined;
    if (!bill) return {};
    const dues = duesInSession(bill, row.month, schedule);
    const suggestedCents = owedFor(bill, dues.length);
    return { dues, suggestedCents, fromSavingsCents: Math.min(suggestedCents, funds.find((f) => f.billId === bill.id)?.balanceCents ?? 0) };
  };
  return {
    ...base, leftCents, heldBackCents, added: added.map(({ bill, dues }) => ({ billId: bill.id, label: bill.name, due: dues[0]!, cents: owedFor(bill, dues.length) })), livingCents: plan.livingCents, heldCents: plan.heldCents ?? 0, noPlaceCents: plan.noPlaceCents ?? 0,
    items: plan.items.map((i) => ({ ...i, ...outcomes[i.key]!, reason: reasons[i.key] ?? null, suggestedCents: suggested[i.key] ?? i.plannedCents, ...asItIs(i) }))
      // A card that belongs to another payday is only a step when there is extra money for it.
      .filter((i) => !i.extraOnly || i.status === 'paid' || i.status === 'skipped' || (i.status === 'pending' && i.suggestedCents > 0)),
    transfers: live.map((t) => ({ ...t, accountName: accounts.find((a) => a.id === t.accountId)?.name ?? '', status: p.transfers[t.accountId] ?? 'pending' })),
  };
}

const personById = (db: Db, id: string): Person => {
  const p = db.prepare('SELECT id, name FROM people WHERE id = ?').get(id) as Person | undefined;
  if (!p) throw new UserError('That person was not found', 404);
  return p;
};

export function startSession(db: Db, me: Person, month: SessionKey, payerId: string): void {
  const schedule = scheduleOf(db);
  orUserError(() => assertSession(month, schedule));
  const payer = personById(db, payerId);
  if (activeRow(db)) throw new UserError('A bill session is already open. Carry on with that one.', 409);
  if (db.prepare('SELECT 1 FROM sessions WHERE month = ?').get(month)) throw new UserError(`That ${isMonthly(schedule) ? 'month' : 'payday'} is already done. To pay something else, use "Something came up" on the home screen.`, 409);
  const current = isMonthly(schedule) ? todayFor(db).slice(0, 7) : payingSession(todayFor(db), schedule);
  const done = db.prepare("SELECT max(month) AS month FROM sessions WHERE status = 'completed'").get() as { month: SessionKey | null };
  // Someone who finished the next one early can carry on to the one after it.
  const latest = sessionAfter(done.month !== null && done.month > current ? done.month : current, schedule);
  if (month < sessionBefore(current, schedule) || month > latest) throw new UserError(`That ${isMonthly(schedule) ? 'month' : 'payday'} is too far away for a session`);
  const progress: Progress = {
    payerId, step: 'checking', checkingCents: null, addedCents: 0, plan: null, planId: null, transfers: {}, otherSpentCents: 0,
  };
  db.prepare("INSERT INTO sessions (id, month, status, started_by, started_at, progress) VALUES (?, ?, 'active', ?, ?, ?)")
    .run(randomUUID(), month, me.id, new Date().toISOString(), JSON.stringify(progress));
  audit(db, me, 'session', `Started the ${month} bill session, with ${payer.name} paying`);
}

export type ProgressInput = {
  step: string; checkingCents?: Cents;
  /** Whether that balance already has the emergency money in it. */
  includesEmergency?: boolean; clearedIds?: string[];
  card?: { id: string; balanceCents: Cents; minimumCents: Cents; statementCents?: Cents | null };
};
export function saveStep(db: Db, input: ProgressInput): void {
  const row = active(db);
  const changesMoney = input.checkingCents !== undefined || input.clearedIds !== undefined || input.card !== undefined;
  if (changesMoney && !nothingRecorded(db, row)) throw new UserError('Payments are already recorded, so the starting balances can no longer change');
  if (changesMoney) row.progress.plan = null;
  if (input.checkingCents !== undefined) {
    row.progress.checkingCents = input.checkingCents;
    // The emergency fund was already lowered, so its money must be counted once: here, or in the balance.
    row.progress.emergencyCents ??= row.progress.addedCents;
    if (input.includesEmergency !== undefined) row.progress.addedCents = input.includesEmergency ? 0 : row.progress.emergencyCents;
    const account = billAccount(db);
    checkingEntered(db, account?.id ?? null);
    if (account) db.prepare('UPDATE accounts SET balance_cents = ?, balance_on = ? WHERE id = ?').run(input.checkingCents, todayFor(db), account.id);
  }
  if (input.clearedIds) setCleared(db, input.clearedIds, true, true);
  if (input.card) {
    const { id, balanceCents, minimumCents, statementCents = null } = input.card;
    const old = readCards(db).find((c) => c.id === id);
    if (!old) throw new UserError('That card was not found', 404);
    db.prepare('UPDATE cards SET balance_cents = ?, minimum_cents = ?, statement_cents = ? WHERE id = ?').run(balanceCents, minimumCents, statementCents, id);
    // What the card's site asks for now already leaves out what was paid.
    if (minimumCents !== old.minimumCents) db.prepare('UPDATE cards SET part_paid_cents = 0 WHERE id = ?').run(id);
    refreshCardDue(db, id, old);
  }
  row.progress.step = input.step;
  saveProgress(db, row);
}

/** Takes emergency money to help cover this month. The person moves it to checking themselves. */
export function addFromEmergency(db: Db, me: Person, cents: Cents): void {
  const row = active(db);
  if (row.progress.checkingCents === null || !nothingRecorded(db, row)) throw new UserError('This can only be done before the plan is agreed');
  const funds = readFunds(db);
  const fund = funds.find((f) => f.kind === 'emergency');
  if (!fund || fund.balanceCents < cents || cents === 0) throw new UserError('The emergency fund does not have that much');
  moveFundMoney(db, funds, funds.map((f) => (f === fund ? { ...f, balanceCents: f.balanceCents - cents } : f)), 'Used to help cover a month', me, { sessionId: row.id });
  recordTransfer(db, me, { from: fund.accountId, cents, reason: 'Emergency money, to help cover the bills' });
  row.progress.emergencyCents = (row.progress.emergencyCents ?? row.progress.addedCents) + cents;
  row.progress.addedCents += cents;
  row.progress.plan = null;
  saveProgress(db, row);
  audit(db, me, 'emergency_used', `Used ${formatMoney(cents)} of the emergency fund to help cover ${row.month}`);
}

export type AgreeInput = { planId: string; overrides: Partial<PlanSettings>; saveAhead: Record<string, Cents>; acceptShort: boolean };
export function agreePlan(db: Db, me: Person, input: AgreeInput): void {
  const row = active(db);
  const { progress, month } = row;
  if (progress.checkingCents === null) throw new UserError('Enter the checking balance first');
  if (!nothingRecorded(db, row)) throw new UserError('Payments are already recorded, so this plan can no longer change');
  const plan = readPlans(db).find((p) => p.id === input.planId);
  if (!plan) throw new UserError('That plan was not found', 404);
  const schedule = scheduleOf(db);
  const whole = orUserError(() => effectivePlan(planForSession(plan.settings, schedule), input.overrides));
  const settings = { ...whole, livingCents: Math.max(0, whole.livingCents - (progress.livingSpentCents ?? 0)) };
  const bills = readBills(db);
  const cards = readCards(db).filter((c) => c.endDate === null);
  const funds = readFunds(db);
  const cardOrder = readCardOrder(db);
  const unclearedCents = unclearedForBills(db);
  const result = orUserError(() => allocate({
    session: month, schedule, paycheckCents: paycheckOf(db), checkingCents: progress.checkingCents! + progress.addedCents, unclearedCents, bills, cards, funds, plan: settings, cardOrder,
    confirmedSaveAhead: input.saveAhead,
  }));
  if ((result.shortfallCents > 0 || result.savingLess.length > 0) && !input.acceptShort) {
    throw new UserError('This plan does not cover everything. Look at what is short, then confirm it.', 409);
  }
  progress.plan = sessionPlanFrom(result, bills, cards, funds, settings, month, schedule, cardOrder);
  progress.planId = plan.id;
  progress.step = 'pay';
  progress.otherSpentCents = 0;
  progress.transfers = {};
  saveProgress(db, row);
  db.prepare(`INSERT INTO month_plans (month, plan_id, overrides) VALUES (?, ?, ?)
    ON CONFLICT (month) DO UPDATE SET plan_id = excluded.plan_id, overrides = excluded.overrides`).run(month, plan.id, JSON.stringify(input.overrides));
  const short = result.shortfallCents > 0 ? `, short by ${formatMoney(result.shortfallCents)}` : '';
  const less = result.savingLess.length ? `, saving less for ${result.savingLess.map((s) => bills.find((b) => b.id === s.billId)?.name).join(', ')}` : '';
  audit(db, me, 'session', `Agreed the plan "${plan.name}" for ${month}${short}${less}`);
}

const checkPaidOn = (db: Db, date: ISODate) => {
  orUserError(() => assertDate(date));
  if (date > todayFor(db)) throw new UserError('The payment date cannot be in the future');
};
/** The device names each payment, so sending it twice after a lost connection records it once. */
const alreadySaved = (db: Db, id: string) => db.prepare('SELECT 1 FROM payments WHERE id = ?').get(id) !== undefined;

export type PayInput = {
  id: string; key: string; amountCents: Cents; paidOn: ISODate; payerId: string; confirmation: string | null; duesCovered: number;
  /** Why the amount was far from the usual one. */
  note?: string | null;
  /** Less than the bill, or a card's minimum, was paid, and the rest is still owed. For a card, false means that nothing more is due now. */
  restOwed?: boolean;
  /** The due date the screen showed for a bill. If the bill has another one by now, nothing is recorded, or its date would move twice. */
  due?: ISODate;
  /** Left out, a bill's own savings are used first and the rest comes from the usual account. Otherwise all of it came from here. See `paidFromOf`. */
  paidFrom?: string;
};
/** Records a bill or card payment, inside the open session if it is on its list, otherwise on its own. */
export function pay(db: Db, me: Person, input: PayInput): void {
  if (alreadySaved(db, input.id)) return;
  checkPaidOn(db, input.paidOn);
  const payer = personById(db, input.payerId);
  const row = activeRow(db);
  const bills = readBills(db);
  const cards = readCards(db);
  const item = row?.progress.plan?.items.find((i) => i.key === input.key);
  if (row && item) {
    const { status } = outcomesOf(db, row, bills, cards).outcomes[item.key]!;
    if (status === 'paid') throw new UserError(`${item.label} is already recorded as paid in this session`, 409);
    db.prepare('DELETE FROM skips WHERE session_id = ? AND (bill_id = ? OR card_id = ?)').run(row.id, item.refId, item.refId);
  }
  const sessionId = item ? row!.id : null;
  const [kind, id] = [input.key.slice(0, 4), input.key.slice(5)];
  const insert = (p: { billId?: string; cardId?: string; label: string; due: ISODate | null; fromFund: Cents; fundId: string | null; fromAccount?: string | undefined; source: string; changed: Changed }) =>
    db.prepare(`INSERT INTO payments (id, bill_id, card_id, session_id, label, due_date, amount_cents, from_fund_cents, fund_id, source, paid_on, paid_by, confirmation, note, changed, from_account_id, account_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(input.id, p.billId ?? null, p.cardId ?? null, sessionId, p.label, p.due, input.amountCents, p.fromFund,
      p.fundId, p.source, input.paidOn, payer.id, input.confirmation, input.note ?? null, JSON.stringify(p.changed), p.fromFund > 0 ? p.fromAccount ?? null : null, p.source === 'other' ? null : from?.accountId ?? usual);
  const usual = billAccount(db)?.id ?? null;
  const from = input.paidFrom === undefined ? null : paidFromOf(db, input.paidFrom);
  /** What goes with a payment when someone chose where all of it came from. */
  const chosen = from && { source: from.source, fromFund: from.fund ? input.amountCents : 0, fundId: from.fund?.id ?? null, fromAccount: from.fund?.accountId };
  let fromChecking = from && (from.source !== 'checking' || from.accountId !== usual) ? 0 : input.amountCents;
  let label: string;
  let restIsOwed = false;

  if (kind === 'card') {
    const card = cards.find((c) => c.id === id);
    if (!card) throw new UserError('That card was not found', 404);
    label = card.name;
    const part = card.partPaidCents ?? 0;
    // Extra on an earlier payday may arrive before the statement does, so it never counts as the minimum.
    const after = item?.extraOnly ? { nextDue: card.nextDue, partPaidCents: part, restIsOwed: false } : cardAfterPayment(card, input.amountCents, input.paidOn, input.restOwed, item !== undefined);
    const [owedCents, statementCents] = [Math.min(card.balanceCents, input.amountCents), Math.min(card.statementCents ?? 0, input.amountCents)];
    insert({ cardId: id, label, due: null, fromFund: 0, fundId: null, source: 'checking', ...chosen,
      changed: { due: [card.nextDue, after.nextDue], part: [part, after.partPaidCents], owedCents, statementCents } });
    db.prepare('UPDATE cards SET balance_cents = balance_cents - ?, statement_cents = statement_cents - ?, next_due = ?, part_paid_cents = ? WHERE id = ?')
      .run(owedCents, statementCents, after.nextDue, after.partPaidCents, id);
    restIsOwed = after.restIsOwed;
  } else {
    const bill = bills.find((b) => b.id === id);
    if (!bill) throw new UserError('That bill was not found', 404);
    label = bill.name;
    if (input.due !== undefined && input.due !== activeDue(bill)) {
      throw new UserError(`The due date of "${label}" has changed since this page was opened. Reload this page, then check whether it still needs to be recorded.`, 409);
    }
    const funds = readFunds(db);
    const fund = funds.find((f) => f.billId === id);
    const owedCents = Math.min(bill.balanceCents ?? 0, input.amountCents);
    if (bill.nextDue === null && bill.balanceCents !== null) {
      // A debt with no due date: any payment just lowers what is owed.
      insert({ billId: id, label, due: null, fromFund: 0, fundId: null, source: bill.paidFrom === 'other' ? 'other' : 'checking', ...chosen, changed: { owedCents } });
      if (!from && bill.paidFrom === 'other') fromChecking = 0;
    } else {
      const home: Household = { bills, funds, payments: [], sessions: row ? [{ id: row.id, month: row.month, status: 'active', startedBy: '' }] : [] };
      const { household, payment } = orUserError(() => recordBillPayment(home, {
        paymentId: input.id, billId: id, sessionId, amountCents: input.amountCents, paidOn: input.paidOn, paidBy: payer.id, duesCovered: input.duesCovered, restOwed: input.restOwed, keepSavings: from !== null,
      }));
      const source = bill.paidFrom === 'other' ? 'other' : payment.fromFundCents > 0 && payment.fromFundCents === input.amountCents ? 'savings' : 'checking';
      const after = household.bills.find((b) => b.id === id)!;
      const savedThrough = household.funds.find((f) => f.billId === id)?.contributedThrough ?? null;
      insert({ billId: id, label, due: bill.nextDue, fromFund: payment.fromFundCents, fundId: payment.fundId, fromAccount: fund?.accountId, source, ...chosen, changed: {
        due: [bill.nextDue, after.nextDue], part: [bill.partPaidCents, after.partPaidCents], owedCents, ...(fund && { contributedThrough: [fund.contributedThrough, savedThrough] }),
      } });
      moveFundMoney(db, funds, household.funds, `Paid "${label}"`, me, { sessionId, paymentId: input.id });
      db.prepare('UPDATE bills SET next_due = ?, part_paid_cents = ? WHERE id = ?').run(after.nextDue, after.partPaidCents, id);
      restIsOwed = input.restOwed === true;
      if (!from) fromChecking = source === 'other' ? 0 : input.amountCents - payment.fromFundCents;
    }
    db.prepare('UPDATE bills SET balance_cents = balance_cents - ? WHERE id = ?').run(owedCents, id);
  }
  if (from?.fund) {
    const funds = readFunds(db);
    moveFundMoney(db, funds, takeFromFund(funds, from.fund, input.amountCents), `Paid "${label}"`, me, { sessionId, paymentId: input.id });
  }
  if (row && item) {
    // Paying one date does not close the others.
    const bill = kind === 'bill' ? readBills(db).find((b) => b.id === id) : undefined;
    const isOpen = restIsOwed || (bill !== undefined && duesInSession(bill, row.month, scheduleOf(db)).length > 0);
    row.progress.part = [...(row.progress.part ?? []).filter((k) => k !== item.key), ...(isOpen ? [item.key] : [])];
  }
  else if (row?.progress.plan) row.progress.otherSpentCents += fromChecking;
  if (row) saveProgress(db, row);
  audit(db, me, 'paid', `Recorded ${formatMoney(input.amountCents)} for "${label}", paid by ${payer.name}${restIsOwed ? ', with the rest still owed' : ''}${input.note ? `. Not the usual amount: ${input.note}` : ''}`);
}

/** The date a skipped item reminds about, or null when nothing would remind. */
function reminderOf(db: Db, item: SessionItem): { kind: string; date: ISODate } | null {
  const bill = item.kind === 'bill' ? readBills(db).find((b) => b.id === item.refId) : undefined;
  const card = item.kind === 'card' ? readCards(db).find((c) => c.id === item.refId) : undefined;
  const date = bill ? activeDue(bill) : card ? activeCardDue(card) : null;
  return date === null ? null : { kind: bill ? 'due' : 'cardDue', date };
}

/** The item stays owed on its own due date. `remindOn` only keeps its reminder quiet until that day. */
export function skip(db: Db, me: Person, key: string, reason: string, remindOn?: ISODate): void {
  const row = active(db);
  const item = row.progress.plan?.items.find((i) => i.key === key);
  if (!item) throw new UserError('That item is not in this session', 404);
  if (outcomesOf(db, row, readBills(db), readCards(db)).outcomes[key]!.status !== 'pending') throw new UserError(`${item.label} is already dealt with`, 409);
  db.prepare('INSERT INTO skips (id, session_id, bill_id, card_id, reason, skipped_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), row.id, item.kind === 'bill' ? item.refId : null, item.kind === 'card' ? item.refId : null, reason, me.id);
  if (remindOn !== undefined) {
    orUserError(() => assertDate(remindOn));
    if (remindOn <= todayFor(db)) throw new UserError('Choose a later day to be reminded again');
    const r = reminderOf(db, item);
    if (r) snooze(db, r.kind, item.refId, r.date, remindOn);
  }
  audit(db, me, 'skipped', `Skipped "${item.label}" this month: ${reason}${remindOn ? `. Remind again on ${remindOn}` : ''}`);
}

/** Takes back every payment for an item, or a skip, in the open session, and puts everything as it was. */
export function undo(db: Db, me: Person, key: string): void {
  const row = active(db);
  const item = row.progress.plan?.items.find((i) => i.key === key);
  if (!item) throw new UserError('That item is not in this session', 404);
  const skipped = db.prepare('DELETE FROM skips WHERE session_id = ? AND (bill_id = ? OR card_id = ?)').run(row.id, item.refId, item.refId);
  const payments = db.prepare('SELECT * FROM payments WHERE session_id = ? AND (bill_id = ? OR card_id = ?) ORDER BY rowid DESC').all(row.id, item.refId, item.refId) as
    Array<PaidRow & { id: string }>;
  if (payments.length === 0) {
    if (skipped.changes === 0) throw new UserError('There is nothing to take back', 409);
    const r = reminderOf(db, item);
    if (r) endSnooze(db, r.kind, item.refId, r.date);
    audit(db, me, 'undone', `Took back skipping "${item.label}"`);
    return;
  }
  // Newest first, so parts of one bill come off in the opposite order.
  for (const p of payments) reversePayment(db, me, p.id, `Took back the payment for "${item.label}"`, row.id);
  const before = row.progress.before?.[key];
  if (before) {
    // Paid before 0.17, which noted the dates here.
    if (item.kind === 'card') db.prepare('UPDATE cards SET next_due = coalesce(?, next_due) WHERE id = ?').run(before.nextDue, item.refId);
    else {
      db.prepare('UPDATE bills SET next_due = ?, part_paid_cents = ? WHERE id = ?').run(before.nextDue, before.partPaidCents ?? 0, item.refId);
      db.prepare('UPDATE funds SET contributed_through = ? WHERE bill_id = ?').run(before.contributedThrough, item.refId);
    }
    delete row.progress.before![key];
  }
  row.progress.part = row.progress.part?.filter((k) => k !== key);
  saveProgress(db, row);
  audit(db, me, 'undone', `Took back the ${formatMoney(sum(payments.map((p) => p.amount_cents)))} payment for "${item.label}"`);
}

/** Records that the money for one account has been moved, or that it will not be this month. */
export function transfer(db: Db, me: Person, accountId: string, done: boolean): void {
  const row = active(db);
  const t = transfersOf(db, row, readBills(db)).find((x) => x.accountId === accountId);
  if (!t) throw new UserError('There is nothing to move to that account', 404);
  if (row.progress.transfers[accountId] === 'done') throw new UserError('That is already recorded', 409);
  const name = readAccounts(db).find((a) => a.id === accountId)!.name;
  if (done) {
    const funds = readFunds(db);
    let home: Household = { bills: [], funds, payments: [], sessions: [{ id: row.id, month: row.month, status: 'active', startedBy: '' }] };
    for (const l of t.lines) home = orUserError(() => recordContribution(home, l.fundId, row.id, l.cents));
    moveFundMoney(db, funds, home.funds, 'Set aside', me, { sessionId: row.id });
    recordTransfer(db, me, { to: accountId, cents: t.totalCents, reason: `Set aside for ${t.lines.map((l) => l.label).join(', ')}` });
    // What was really moved, whatever happens to those bills later.
    row.progress.plan!.transfers = row.progress.plan!.transfers.map((x) => (x.accountId === accountId ? t : x));
    audit(db, me, 'set_aside', `Moved ${formatMoney(t.totalCents)} to "${name}"`);
  } else audit(db, me, 'set_aside', `Did not move ${formatMoney(t.totalCents)} to "${name}" this month`);
  row.progress.transfers[accountId] = done ? 'done' : 'skipped';
  saveProgress(db, row);
}

/** The month as it stands at the moment it is finished. */
function summarize(db: Db, row: SessionRow): FinishedMonth {
  const [bills, cards, accounts] = [readBills(db), readCards(db), readAccounts(db)];
  const { items, transfers, payer, livingCents, heldCents, noPlaceCents, leftCents } = readSession(db, bills, cards, accounts)!;
  return {
    finishedOn: todayFor(db), payer: payer.name, planName: readPlans(db).find((p) => p.id === row.progress.planId)?.name ?? '',
    moneyInCents: row.progress.plan!.moneyInCents, livingCents, heldCents, noPlaceCents, leftCents,
    items: items!.flatMap(({ key, label, kind, status, plannedCents, reason }) => (status === 'pending' || status === 'notDue' ? []
      : [{ key, label, kind, status, plannedCents, reason, ...(bills.some((b) => key === `bill:${b.id}` && isWeekly(b)) && { weekly: true }) }])),
    transfers: transfers.map(({ status, ...t }) => ({ ...t, done: status === 'done' })),
    goals: readFunds(db).flatMap((f) => {
      const bill = bills.find((b) => b.id === f.billId);
      return bill?.endDate && f.balanceCents === 0 ? [] : [{ label: f.label, balanceCents: f.balanceCents, goalCents: bill ? bill.expectedCents : f.targetCents }];
    }),
    cards: cards.filter((c) => c.endDate === null).map((c) => ({ name: c.name, balanceCents: c.balanceCents })),
  };
}

/** Closes the session. Anything not dealt with must be skipped on purpose, never silently. */
export function finishSession(db: Db, me: Person, skipRest: boolean): void {
  const row = active(db);
  const plan = row.progress.plan;
  if (!plan) throw new UserError('Agree the plan first');
  const { outcomes } = outcomesOf(db, row, readBills(db), readCards(db));
  const items = plan.items.filter((i) => outcomes[i.key]!.status === 'pending' && !i.extraOnly);
  const transfers = transfersOf(db, row, readBills(db)).filter((t) => !row.progress.transfers[t.accountId]);
  if (items.length + transfers.length > 0 && !skipRest) {
    throw new UserError(`Not finished yet: ${[...items.map((i) => i.label), ...(transfers.length ? ['the savings transfer'] : [])].join(', ')}`, 409);
  }
  for (const i of items) skip(db, me, i.key, 'Session finished early');
  for (const t of transfers) transfer(db, me, t.accountId, false);
  // Read again: skipping and transfers have just changed what is saved.
  const last = active(db);
  last.progress.finished = summarize(db, last);
  saveProgress(db, last);
  db.prepare("UPDATE sessions SET status = 'completed', completed_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
  const paid = Object.values(outcomes).filter((o) => o.status === 'paid' || o.status === 'part');
  audit(db, me, 'session', `Finished the ${row.month} bill session: ${paid.length} paid, ${formatMoney(sum(paid.map((o) => o.paidCents)))} in all`);
}

export function cancelSession(db: Db, me: Person): void {
  const row = active(db);
  if (!nothingRecorded(db, row)) throw new UserError('Payments are already recorded. Finish this session instead.');
  if ((row.progress.emergencyCents ?? row.progress.addedCents) > 0) throw new UserError('Emergency money was already moved for this session. Finish it instead.');
  db.prepare('UPDATE fund_movements SET session_id = NULL WHERE session_id = ?').run(row.id);
  db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
  audit(db, me, 'session', `Cancelled the ${row.month} bill session before anything was paid`);
}

export type OneOffInput = { id: string; label: string; amountCents: Cents; source: SourceKind; paidOn: ISODate; payerId: string; confirmation: string | null;
  /** For money from checking: another checking account, or `untracked`. */
  paidFrom?: string;
};
/** Records something unexpected. It never opens or changes a session's own list. */
export function oneOff(db: Db, me: Person, input: OneOffInput): void {
  if (alreadySaved(db, input.id)) return;
  checkPaidOn(db, input.paidOn);
  const payer = personById(db, input.payerId);
  const funds = readFunds(db);
  const home = orUserError(() => recordOneOff({ bills: [], funds, sessions: [], payments: [] }, {
    paymentId: input.id, label: input.label, amountCents: input.amountCents, source: input.source, paidOn: input.paidOn, paidBy: payer.id,
  }));
  const p = home.payments[0]!;
  const usual = billAccount(db)?.id ?? null;
  const from = input.paidFrom === undefined ? null : paidFromOf(db, input.paidFrom);
  if (from && (input.source !== 'checking' || from.fund)) throw new UserError('Choose where it was paid from');
  const accountId = from ? from.accountId : usual;
  const row = activeRow(db);
  const plan = row?.progress.plan;
  /** Living money is already kept back in the plan, so spending it lowers that and leaves the rest alone. */
  const livingCents = plan && input.source === 'living' ? Math.min(plan.livingCents, input.amountCents) : 0;
  const changed: Changed = livingCents > 0 ? { living: { sessionId: row!.id, cents: livingCents } } : {};
  db.prepare(`INSERT INTO payments (id, label, amount_cents, from_fund_cents, fund_id, source, paid_on, paid_by, confirmation, changed, from_account_id, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(input.id, input.label, input.amountCents, p.fromFundCents, p.fundId, from?.source ?? input.source, input.paidOn, payer.id, input.confirmation, JSON.stringify(changed),
      p.fromFundCents > 0 ? funds.find((f) => f.id === p.fundId)?.accountId ?? null : null, accountId);
  moveFundMoney(db, funds, home.funds, `Paid "${input.label}"`, me, { paymentId: input.id });
  if (row && plan) {
    row.progress.otherSpentCents += from && (from.source !== 'checking' || from.accountId !== usual) ? 0 : input.amountCents - p.fromFundCents;
    plan.livingCents -= livingCents;
    row.progress.livingSpentCents = (row.progress.livingSpentCents ?? 0) + livingCents;
    saveProgress(db, row);
  }
  audit(db, me, 'one_off', `Recorded ${formatMoney(input.amountCents)} for "${input.label}", paid by ${payer.name}`);
}
