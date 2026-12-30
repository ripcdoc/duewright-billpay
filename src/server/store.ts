import { randomUUID } from 'node:crypto';
import { addDays, bySoonest, cardDueFrom, cardReminders, daysBetween, DEFAULT_LEAD_DAYS, DEFAULT_TIME_ZONE, formatMoney, fundUsed, isFrequent, isRepeating, isSnoozed, isWeekly, nextSession, otherReminders, priceRise, recentAmount, remindersFor, sessionDay, snoozeKind, sum, todayIn } from '../money/index.ts';
import type { Bill, Card, CardOrder, DebtItem, Fund, NotPaying, PaySchedule, PlanSettings, PricePaid, PriceRise, Reminder, SessionKey, Snooze, Task } from '../money/index.ts';
import type { Person } from './auth.ts';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';
import { isCalendarOn } from './calendar.ts';
import { readSession } from './session.ts';
import type { SessionState } from './session.ts';
import { backupCodesLeft, hasTwoStep } from './two-step.ts';
import type { SelfUpdate } from './self-update.ts';
import type { UpdateStatus } from './updates.ts';

export type AccountType = 'checking' | 'vault' | 'savings';
export type Account = {
  id: string; name: string; type: AccountType; lastFour: string | null; ableFeatures: boolean;
  balanceCents: number; balanceOn: string | null;
};
export type Consequence = 'shutoff' | 'taxClaim';
export type BillRecord = Bill & {
  category: string | null; website: string | null; phone: string | null; notes: string | null;
  autopay: boolean; amountIsEstimate: boolean; subscription: boolean;
  /** Only for debts with no due date. */
  balanceCents: number | null;
  consequence: Consequence | null;
};
export type CardRecord = Card & {
  lastFour: string | null; website: string | null; phone: string | null; endDate: string | null;
  limitCents: number | null;
};
/** Dated, newest first. `key` is "bill:" or "card:" and the id. */
export type BillNote = { id: string; key: string; note: string; notedOn: string; notedBy: string };
export type FollowUp = { id: string; note: string; addedOn: string; addedBy: string };
/** What a bill's own payments say about its price. `recentCents` is only for bills that come every month or more often. */
export type Price = { billId: string; rise: PriceRise | null; recentCents: number | null };
export type Plan = { id: string; name: string; settings: PlanSettings };
export type MonthPlan = { month: SessionKey; planId: string; overrides: Partial<PlanSettings> };

/** A payment or a savings transfer that nobody has ticked as having left checking. */
export type Uncleared = { id: string; kind: 'payment' | 'transfer'; label: string; cents: number; paidOn: string; accountId: string | null };
export type AppState = {
  version: string;
  today: string;
  lastBackup: string | null;
  /** True when there has been no good backup for two days. */
  backupLate: boolean;
  /** Null when looking for updates is turned off. */
  update: UpdateStatus | null;
  /** null where the Update button has not been set up on the server. */
  selfUpdate: SelfUpdate | null;
  /** Reminders by email, and why the last one failed, if it did. Null while practicing. */
  email: { on: boolean; problem: string | null } | null;
  /** True when this is a throwaway copy for practicing. */
  practice: boolean;
  me: Person;
  /** Null unless this person signs in with a second step. */
  twoStep: { backupCodesLeft: number } | null;
  people: Array<{ id: string; name: string; canSignIn: boolean }>;
  settings: { billDay: number; billDaySet: boolean; schedule: PaySchedule; paycheckCents: number | null; timeZone: string; legacyImported: boolean; setupDone: boolean; sampleData: boolean;
    /** Usual reminder days for new bills. */
    leadDays: { monthly: number[]; other: number[] };
    cardOrder: CardOrder;
    /** Written for whoever has to take over the bills. */
    handoverNote: string | null;
    /** True when calendar apps can read the due dates from a secret address. */
    calendarOn: boolean;
    /** What was owed on cards when someone began measuring progress. */
    cardDebtStart: { date: string; cents: number } | null;
  };
  accounts: Account[];
  /** The account bills are paid from. null without a checking account, or with several until someone says which. */
  billsFrom: string | null;
  closedAccounts: Array<{ id: string; name: string; closedOn: string }>;
  bills: BillRecord[];
  cards: CardRecord[];
  funds: Fund[];
  plans: Plan[];
  monthPlans: MonthPlan[];
  /** Payments and transfers that have not left the account that usually pays the bills. */
  unclearedCents: number;
  /** The same one by one for every checking account, so they can be ticked off. */
  uncleared: Uncleared[];
  /** What was recorded since, or is not taken off, the balance that was entered. By checking account, for those with a balance. */
  notInBalance: Record<string, { paidCents: number; movedCents: number; loadedCents: number }>;
  /** Months, or paydays when there are several a month. */
  completedMonths: SessionKey[];
  /** The session still to do, or the one that is open. */
  nextSession: SessionKey;
  /** What the last session left in checking for later paydays, until the next one comes. */
  heldCents: number;
  session: SessionState | null;
  reminders: Reminder[];
  debtItems: DebtItem[];
  tasks: Task[];
  /** Only for bills paid often enough to tell. */
  prices: Price[];
  /** Set aside to look into, oldest first. */
  followUps: FollowUp[];
  billNotes: BillNote[];
  /** For accounts with the twice-a-year checkup. */
  checkups: Array<{ accountId: string; name: string; lastDone: string | null; exchangesThisYear: number }>;
  /** Emergency money used and not yet put back. */
  emergencyUsedCents: number;
  /** What is still missing from the emergency fund, and what someone chose to put back each month. 0 means they chose not to, null that nobody has chosen. */
  refill: { dueCents: number; monthlyCents: number | null };
};

type Row = Record<string, any>;
const bool = (value: number) => value === 1;

export function getSetting(db: Db, key: string): string | undefined {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}
export const setSetting = (db: Db, key: string, value: string) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);

export const readCardOrder = (db: Db): CardOrder => (getSetting(db, 'cardOrder') === 'smallest' ? 'smallest' : 'apr');
/** Once a month on the bill day, unless the household entered several paydays. */
export function scheduleOf(db: Db): PaySchedule {
  const paydays = JSON.parse(getSetting(db, 'paydays') ?? 'null') as PaySchedule | null;
  return paydays ?? Number(getSetting(db, 'billDay') ?? 1);
}
/** What a paycheck usually brings, or null when it was not given. */
export const paycheckOf = (db: Db): number | null => JSON.parse(getSetting(db, 'paycheckCents') ?? 'null');
export const timeZoneOf = (db: Db) => getSetting(db, 'timeZone') ?? DEFAULT_TIME_ZONE;
export const todayFor = (db: Db) => todayIn(new Date(), timeZoneOf(db));

export const audit = (db: Db, who: Person | null, action: string, detail: string) =>
  db.prepare('INSERT INTO audit_log (at, person_id, action, detail) VALUES (?, ?, ?, ?)')
    .run(new Date().toISOString(), who?.id ?? null, action, detail);

function choices(db: Db, column: 'bill_id' | 'card_id'): Map<string, NotPaying> {
  const rows = db.prepare(`SELECT n.*, p.name AS who FROM not_paying n JOIN people p ON p.id = n.decided_by
    WHERE n.ended_on IS NULL AND n.${column} IS NOT NULL`).all() as Row[];
  return new Map(rows.map((r) => [r[column], {
    mode: r.mode, decidedBy: r.who, decidedOn: r.decided_on,
    ...(r.part_cents !== null && { partCents: r.part_cents }),
    ...(r.until !== null && { until: r.until }),
    ...(r.reason !== null && { reason: r.reason }),
    ...(r.review_date !== null && { reviewDate: r.review_date }),
  }]));
}

export function readBills(db: Db): BillRecord[] {
  const notPaying = choices(db, 'bill_id');
  return (db.prepare('SELECT * FROM bills ORDER BY name COLLATE NOCASE').all() as Row[]).map((r) => ({
    id: r.id, name: r.name, category: r.category, website: r.website, phone: r.phone, notes: r.notes,
    autopay: bool(r.autopay), priority: r.priority, everyMonths: r.every_months, everyWeeks: r.every_weeks, nextDue: r.next_due, dueDay: r.due_day,
    expectedCents: r.expected_cents, partPaidCents: r.part_paid_cents, amountIsEstimate: bool(r.amount_is_estimate), subscription: bool(r.is_subscription), balanceCents: r.balance_cents,
    paidFrom: r.paid_from, saveAhead: bool(r.save_ahead), leadDays: JSON.parse(r.lead_days), consequence: r.consequence,
    startDate: r.start_date, endDate: r.end_date, notPaying: notPaying.get(r.id) ?? null,
  }));
}

export function readCards(db: Db): CardRecord[] {
  const notPaying = choices(db, 'card_id');
  return (db.prepare('SELECT * FROM cards ORDER BY name COLLATE NOCASE').all() as Row[]).map((r) => ({
    id: r.id, name: r.name, lastFour: r.last_four, website: r.website, phone: r.phone, balanceCents: r.balance_cents,
    minimumCents: r.minimum_cents, aprBasisPoints: r.apr_basis_points, dueDay: r.due_day, nextDue: r.next_due, endDate: r.end_date,
    partPaidCents: r.part_paid_cents, statementCents: r.statement_cents, limitCents: r.limit_cents,
    notPaying: notPaying.get(r.id) ?? null,
  }));
}

/** Call after a card is added or edited. A new due day, or a new balance on a cleared card, starts from today, so it is never born overdue. */
export function refreshCardDue(db: Db, id: string, old?: CardRecord): void {
  const card = readCards(db).find((c) => c.id === id)!;
  const keep = old && card.nextDue !== null && old.dueDay === card.dueDay && old.balanceCents > 0;
  if (!keep) db.prepare('UPDATE cards SET next_due = ?, part_paid_cents = 0 WHERE id = ?').run(card.dueDay === null ? null : cardDueFrom(card.dueDay, todayFor(db)), id);
}

export const readFunds = (db: Db): Fund[] =>
  (db.prepare('SELECT * FROM funds ORDER BY rowid').all() as Row[]).map((r) => ({
    id: r.id, label: r.label, kind: r.kind, billId: r.bill_id, accountId: r.account_id, balanceCents: r.balance_cents,
    targetCents: r.target_cents, contributedThrough: r.contributed_through,
  }));

/** The accounts in use. Closed ones are left out. */
export const readAccounts = (db: Db): Account[] =>
  (db.prepare('SELECT * FROM accounts WHERE closed_on IS NULL ORDER BY rowid').all() as Row[]).map((r) => ({
    id: r.id, name: r.name, type: r.type, lastFour: r.last_four, ableFeatures: bool(r.able_features),
    balanceCents: r.balance_cents, balanceOn: r.balance_on,
  }));

export const readPlans = (db: Db): Plan[] => (db.prepare('SELECT * FROM plans ORDER BY rowid').all() as Row[]).map((r) => ({
  id: r.id, name: r.name,
  settings: {
    livingCents: r.living_cents, holidayCents: r.holiday_cents, unexpectedCents: r.unexpected_cents, emergencyCents: r.emergency_cents,
    extraCard: r.extra_card_mode === 'rest' ? { mode: 'rest' } : { mode: 'fixed', cents: r.extra_card_cents },
  },
}));

export const readTasks = (db: Db): Task[] =>
  (db.prepare('SELECT * FROM tasks WHERE end_date IS NULL ORDER BY next_due IS NULL, next_due').all() as Row[]).map((r) => ({
    id: r.id, name: r.name, notes: r.notes, nextDue: r.next_due, dueDay: r.due_day, everyMonths: r.every_months, leadDays: r.lead_days,
  }));

const emergencyUsed = (db: Db) => fundUsed(db.prepare(`SELECT m.id, m.amount_cents AS cents FROM fund_movements m JOIN funds f ON f.id = m.fund_id
  WHERE f.kind = 'emergency' ORDER BY m.rowid`).all() as Array<{ id: string; cents: number }>);
function readRefill(db: Db, funds: Fund[]): AppState['refill'] {
  const fund = funds.find((f) => f.kind === 'emergency');
  const { usedCents, since } = emergencyUsed(db);
  const room = fund?.targetCents == null ? Infinity : Math.max(0, fund.targetCents - fund.balanceCents);
  const saved = JSON.parse(getSetting(db, 'emergencyRefill') ?? 'null') as { monthlyCents: number; since: string } | null;
  return { dueCents: fund ? Math.min(usedCents, room) : 0, monthlyCents: saved && saved.since === since ? saved.monthlyCents : null };
}
/** Saves what to put back each month until the fund is full again. 0 means nothing. Plans themselves stay as they are. */
export function chooseRefill(db: Db, who: Person, monthlyCents: number): void {
  if (readRefill(db, readFunds(db)).dueCents === 0) throw new UserError('The emergency fund has nothing missing');
  setSetting(db, 'emergencyRefill', JSON.stringify({ monthlyCents, since: emergencyUsed(db).since }));
  audit(db, who, 'emergency_refill', monthlyCents ? `Chose to put ${formatMoney(monthlyCents)} a month back into the emergency fund` : 'Chose not to put emergency money back for now');
}

/** Looks for prices that went up. Bills that ended, or that someone chose not to pay in full, are left out. */
export function readPrices(db: Db, bills: BillRecord[], today: string): Price[] {
  const seen = new Map((db.prepare('SELECT id, price_seen_cents AS cents FROM bills').all() as Array<{ id: string; cents: number | null }>).map((r) => [r.id, r.cents ?? 0]));
  const paid = new Map<string, PricePaid[]>();
  // Long enough to hold two payments of a bill that comes once a year. A bill paid in parts counts once, for all of it.
  const rows = db.prepare(`SELECT bill_id AS id, due_date AS due, max(paid_on) AS paidOn, sum(amount_cents) AS cents,
    max(json_extract(changed, '$.due[1]')) AS movedTo FROM payments
    WHERE bill_id IS NOT NULL AND paid_on >= ? GROUP BY bill_id, coalesce(due_date, id) ORDER BY max(paid_on), max(rowid)`)
    .all(addDays(today, -800)) as Array<PricePaid & { id: string; due: string | null; movedTo: string | null }>;
  const weeksOf = new Map(bills.map((b) => [b.id, b.everyWeeks]));
  const unfinished = new Set(bills.filter((b) => b.partPaidCents > 0).map((b) => `${b.id} ${b.nextDue}`));
  for (const { id, due, movedTo, paidOn, cents } of rows) {
    if (unfinished.has(`${id} ${due}`)) continue;
    const weeks = weeksOf.get(id);
    // One payment often covers several weeks. The price is what one of them cost.
    const dates = weeks && due && movedTo ? Math.max(1, Math.round(daysBetween(due, movedTo) / (weeks * 7))) : 1;
    paid.set(id, [...(paid.get(id) ?? []), { paidOn, cents: Math.round(cents / dates) }]);
  }
  return bills.flatMap((b) => {
    const payments = paid.get(b.id);
    if (!payments || !isRepeating(b) || b.endDate !== null || b.notPaying) return [];
    const found = priceRise(payments, b.everyMonths ?? 1, today);
    // What people buy every week goes up and down by itself, so only a steady price that jumped says something.
    const rise = isWeekly(b) && found?.kind !== 'jump' ? null : found;
    const price = { billId: b.id, rise: rise && rise.toCents > seen.get(b.id)! ? rise : null, recentCents: isFrequent(b) ? recentAmount(payments) : null };
    return price.rise || price.recentCents !== null ? [price] : [];
  });
}

/** Everything that takes money out of checking. A transfer with no account to come from is from checking too. */
/** The account bills are paid from: the only checking account, or the one someone chose. null when nobody has said yet. */
export function billAccount(db: Db): Account | null {
  const checking = readAccounts(db).filter((a) => a.type === 'checking');
  return checking.length === 1 ? checking[0]! : checking.find((a) => a.id === getSetting(db, 'billsFrom')) ?? null;
}
/** Makes a change that may also change which account usually pays the bills. That one stays, unless it is no longer there or `choose` names another. */
export function changeBillAccount(db: Db, make: () => { choose?: string } | void): void {
  const before = billAccount(db);
  if (before) {
    setSetting(db, 'billsFrom', before.id);
    // What it paid so far stays with it.
    db.prepare("UPDATE payments SET account_id = ? WHERE account_id IS NULL AND source <> 'other'").run(before.id);
    db.prepare('UPDATE transfers SET from_account_id = ? WHERE from_account_id IS NULL').run(before.id);
  }
  const choose = make()?.choose;
  if (choose) setSetting(db, 'billsFrom', choose);
  const now = billAccount(db);
  // An open session counts its payments against the account it started with.
  if (before && now?.id !== before.id && db.prepare("SELECT 1 FROM sessions WHERE status = 'active'").get()) {
    throw new UserError('Finish or cancel the open bill session first. Then change which account usually pays the bills.', 409);
  }
  if (!now || before) return;
  // What the last session paid is only known to be missing from the balance that session started from. There a tick says nothing about the balance.
  const last = db.prepare("SELECT id, started_at AS at, progress, json_extract(progress, '$.checkingCents') AS cents FROM sessions WHERE json_extract(progress, '$.checkingCents') IS NOT NULL ORDER BY started_at DESC LIMIT 1")
    .get() as { id: string; at: string; progress: string; cents: number } | undefined;
  const isStart = now.balanceOn !== null && last?.cents === now.balanceCents;
  const ofSession = {
    payments: 'session_id = @id OR (session_id IS NULL AND paid_on > date(@at))',
    transfers: `reason LIKE 'Set aside for %' AND moved_on >= date(@at, '-1 day') AND EXISTS (SELECT 1 FROM json_each(@progress, '$.transfers') d WHERE d.key = to_account_id AND d.value = 'done')`,
  };
  for (const [table, column] of [['payments', 'account_id'], ['transfers', 'from_account_id']] as const) {
    if (isStart) db.prepare(`UPDATE ${table} SET in_balance = 0 WHERE ${column} IS NULL AND (cleared = 0 OR ${ofSession[table]})`).run(last!);
    else db.prepare(`UPDATE ${table} SET in_balance = 1 WHERE ${column} IS NULL`).run();
  }
}

/** A payment or transfer with no account named came from the account that usually pays the bills. */
const isFromChecking = (t: string) => `(${t}.from_account_id IS NULL OR ${t}.from_account_id IN (SELECT id FROM accounts WHERE type = 'checking'))`;
const FROM_CHECKING = `
  SELECT id, 'payment' AS kind, label, amount_cents - from_fund_cents AS cents, paid_on AS paidOn, coalesce(account_id, @billsFrom) AS accountId, cleared, in_balance, rowid AS n
    FROM payments WHERE source <> 'other' AND amount_cents > from_fund_cents
  UNION ALL
  SELECT t.id, 'transfer', 'Moved to ' || a.name, t.amount_cents, t.moved_on, coalesce(t.from_account_id, @billsFrom), t.cleared, t.in_balance, t.rowid
    FROM transfers t JOIN accounts a ON a.id = t.to_account_id WHERE ${isFromChecking('t')}`;
const billsFrom = (db: Db) => ({ billsFrom: billAccount(db)?.id ?? null });
/** Payments and transfers that have not left their checking account yet. */
export const readUncleared = (db: Db) =>
  db.prepare(`SELECT id, kind, label, cents, paidOn, accountId FROM (${FROM_CHECKING}) WHERE cleared = 0 ORDER BY paidOn, kind, n`).all(billsFrom(db)) as Uncleared[];
/** Only those from the account that usually pays the bills, which is the one a session counts. */
export const unclearedForBills = (db: Db) => {
  const usual = billAccount(db)?.id ?? null;
  return sum(readUncleared(db).filter((u) => u.accountId === usual).map((u) => u.cents));
};
function readNotInBalance(db: Db, accounts: Account[]): AppState['notInBalance'] {
  const rows = db.prepare(`SELECT accountId, kind, sum(cents) AS cents FROM (${FROM_CHECKING}) WHERE in_balance = 0 GROUP BY accountId, kind`).all(billsFrom(db)) as Array<Pick<Uncleared, 'accountId' | 'kind' | 'cents'>>;
  const loads = db.prepare('SELECT to_account_id AS id, sum(amount_cents) AS cents FROM transfers WHERE loads = 1 GROUP BY to_account_id').all() as Array<{ id: string; cents: number }>;
  return Object.fromEntries(accounts.filter((a) => a.type === 'checking' && a.balanceOn !== null).map((a) => {
    const of = (kind: Uncleared['kind']) => rows.find((r) => r.accountId === a.id && r.kind === kind)?.cents ?? 0;
    return [a.id, { paidCents: of('payment'), movedCents: of('transfer'), loadedCents: loads.find((l) => l.id === a.id)?.cents ?? 0 }];
  }));
}
/** Call when a checking balance is entered: what has left that account by then is already off it, and the rest is not. null when nobody has said which account it is. */
export function checkingEntered(db: Db, accountId: string | null): void {
  for (const [table, column] of [['payments', 'account_id'], ['transfers', 'from_account_id']]) {
    db.prepare(`UPDATE ${table} SET in_balance = cleared WHERE coalesce(${column}, @billsFrom) IS @accountId`).run({ ...billsFrom(db), accountId });
  }
  db.prepare('UPDATE transfers SET loads = 0 WHERE to_account_id = ?').run(accountId);
}

/** Where a payment came from: `account:` and a checking account, `fund:` and a savings item, or `untracked` for an account that is not in Duewright. */
export type PaidFrom = { source: 'checking' | 'savings' | 'other'; accountId: string | null; fund: Fund | null };
export function paidFromOf(db: Db, key: string): PaidFrom {
  const id = key.slice(key.indexOf(':') + 1);
  if (key === 'untracked') return { source: 'other', accountId: null, fund: null };
  if (key.startsWith('fund:')) {
    const fund = readFunds(db).find((f) => f.id === id);
    if (fund) return { source: 'savings', accountId: null, fund };
  } else if (key.startsWith('account:') && readAccounts(db).some((a) => a.id === id && a.type === 'checking')) return { source: 'checking', accountId: id, fund: null };
  throw new UserError('Choose where it was paid from', 404);
}
/** Names where each payment `p` came from. `PLACES` goes with the columns, `PLACE_JOINS` with the tables, and `@billsFrom` is the usual account, or null. */
export const PLACES = 'p.source, p.from_fund_cents AS fromFundCents, savings.name AS savings, checking.name AS account';
export const PLACE_JOINS = `LEFT JOIN accounts savings ON savings.id = p.from_account_id
  LEFT JOIN accounts checking ON p.source <> 'other' AND checking.id = coalesce(p.account_id, @billsFrom)`;
/** Takes a payment out of a savings item that someone chose for it. */
export function takeFromFund(funds: Fund[], fund: Fund, cents: number): Fund[] {
  const now = funds.find((f) => f.id === fund.id)!;
  if (now.balanceCents < cents) throw new UserError(`"${fund.label}" only has ${formatMoney(now.balanceCents)}`);
  return funds.map((f) => (f.id === fund.id ? { ...f, balanceCents: f.balanceCents - cents } : f));
}
/** `withBalance` is for ticks made while entering the balance, so that balance already has them taken off. */
export function setCleared(db: Db, ids: string[], cleared: boolean, withBalance = false): void {
  for (const id of ids) {
    const changes = ['payments', 'transfers'].map((table) => db.prepare(`UPDATE ${table} SET cleared = ?, in_balance = CASE WHEN ? THEN 1 WHEN ? THEN in_balance ELSE 0 END WHERE id = ?`)
      .run(Number(cleared), Number(cleared && withBalance), Number(cleared), id).changes);
    if (sum(changes) !== 1) throw new UserError('That payment was not found', 404);
  }
}

/** Keeps one reminder quiet until a day. What is owed, and when, stays as it is. */
export function snooze(db: Db, kind: string, refId: string, date: string, until: string): void {
  // A snooze from an earlier version may have been saved for the overdue bill.
  endSnooze(db, kind, refId, date);
  db.prepare('INSERT INTO snoozes (kind, ref_id, date, until) VALUES (?, ?, ?, ?)').run(snoozeKind(kind), refId, date, until);
}
export const endSnooze = (db: Db, kind: string, refId: string, date: string) =>
  db.prepare('DELETE FROM snoozes WHERE kind IN (?, ?) AND ref_id = ? AND date = ?').run(kind, snoozeKind(kind) === 'due' ? 'overdue' : kind, refId, date);

export function readState(db: Db, me: Person, extra: Pick<AppState, 'version' | 'lastBackup' | 'backupLate' | 'update' | 'selfUpdate' | 'email' | 'practice'>): AppState {
  const savedBillDay = getSetting(db, 'billDay');
  const billDay = Number(savedBillDay ?? 1);
  const schedule = scheduleOf(db);
  const today = todayFor(db);
  const bills = readBills(db);
  const cards = readCards(db);
  const funds = readFunds(db);
  const accounts = readAccounts(db);
  const completedMonths = (db.prepare("SELECT month FROM sessions WHERE status = 'completed' ORDER BY month").all() as Row[]).map((r) => r.month);
  const session = readSession(db, bills, cards, accounts);
  const next = session?.month ?? nextSession(today, schedule, completedMonths);
  const lastPlan = today >= sessionDay(next, schedule) ? undefined
    : db.prepare("SELECT progress FROM sessions WHERE status = 'completed' ORDER BY month DESC LIMIT 1").get() as { progress: string } | undefined;
  const uncleared = readUncleared(db);
  const debtItems = (db.prepare('SELECT * FROM debt_items ORDER BY deadline').all() as Row[])
    .map((r) => ({ id: r.id, billId: r.bill_id, title: r.title, deadline: r.deadline, notes: r.notes, done: bool(r.done) }));
  const tasks = readTasks(db);
  const checkups = accounts.filter((a) => a.ableFeatures).map((a) => {
    const events = db.prepare('SELECT kind, done_on FROM account_events WHERE account_id = ? ORDER BY done_on').all(a.id) as Row[];
    return {
      accountId: a.id, name: a.name, lastDone: events.filter((e) => e.kind === 'checkup').at(-1)?.done_on ?? null,
      exchangesThisYear: events.filter((e) => e.kind === 'exchange' && e.done_on.startsWith(today.slice(0, 4))).length,
    };
  });
  const snoozes = (db.prepare('SELECT kind, ref_id AS refId, date, until FROM snoozes').all() as Snooze[]);
  const choices = [...bills, ...cards].flatMap((x) => (x.notPaying && x.endDate === null ? [{ refId: x.id, label: x.name, notPaying: x.notPaying }] : []));
  const leads = getSetting(db, 'leadDays');
  const leadDays: AppState['settings']['leadDays'] = leads
    ? JSON.parse(leads) : { monthly: [...DEFAULT_LEAD_DAYS.monthly], other: [...DEFAULT_LEAD_DAYS.other] };
  const reminders = bySoonest([
    ...remindersFor(bills, debtItems, today),
    ...cardReminders(cards.filter((c) => c.endDate === null), leadDays.monthly, today),
    ...otherReminders({ today, schedule, session: session || bills.length + cards.length === 0 ? null : next, checkups, tasks, choices }),
  ]).filter((r) => !isSnoozed(r, snoozes, today));
  return {
    ...extra, me, today, completedMonths, session, uncleared, notInBalance: readNotInBalance(db, accounts), billsFrom: billAccount(db)?.id ?? null, debtItems, tasks, checkups, reminders,
    nextSession: next, heldCents: lastPlan ? JSON.parse(lastPlan.progress).plan?.heldCents ?? 0 : 0, emergencyUsedCents: emergencyUsed(db).usedCents, refill: readRefill(db, funds),
    twoStep: hasTwoStep(db, me.id) ? { backupCodesLeft: backupCodesLeft(db, me.id) } : null,
    people: (db.prepare('SELECT id, name, password_hash IS NOT NULL AS can FROM people ORDER BY rowid').all() as Row[])
      .map((r) => ({ id: r.id, name: r.name, canSignIn: bool(r.can) })),
    followUps: db.prepare(`SELECT f.id, f.note, f.added_on AS addedOn, p.name AS addedBy FROM follow_ups f JOIN people p ON p.id = f.added_by
      WHERE f.done_on IS NULL ORDER BY f.rowid`).all() as FollowUp[],
    billNotes: db.prepare(`SELECT n.id, CASE WHEN n.bill_id IS NOT NULL THEN 'bill:' || n.bill_id ELSE 'card:' || n.card_id END AS key, n.note, n.noted_on AS notedOn, p.name AS notedBy
      FROM bill_notes n JOIN people p ON p.id = n.noted_by ORDER BY n.noted_on DESC, n.rowid DESC`).all() as BillNote[],
    settings: {
      billDay, billDaySet: savedBillDay !== undefined, schedule, paycheckCents: paycheckOf(db), timeZone: timeZoneOf(db),
      legacyImported: getSetting(db, 'legacyImportedOn') !== undefined,
      setupDone: getSetting(db, 'setupDone') !== undefined, sampleData: getSetting(db, 'sampleData') !== undefined,
      leadDays, cardOrder: readCardOrder(db), cardDebtStart: JSON.parse(getSetting(db, 'cardDebtStart') ?? 'null'),
      handoverNote: getSetting(db, 'handoverNote') ?? null, calendarOn: isCalendarOn(db),
    },
    closedAccounts: db.prepare('SELECT id, name, closed_on AS closedOn FROM accounts WHERE closed_on IS NOT NULL ORDER BY closed_on DESC, rowid').all() as AppState['closedAccounts'],
    accounts, bills, cards, funds, prices: readPrices(db, bills, today),
    plans: readPlans(db),
    monthPlans: (db.prepare('SELECT * FROM month_plans ORDER BY month').all() as Row[])
      .map((r) => ({ month: r.month, planId: r.plan_id, overrides: JSON.parse(r.overrides) })),
    unclearedCents: unclearedForBills(db),
  };
}

type MovementRefs = { sessionId?: string | null; paymentId?: string | null };

/** Saves changed portion balances, with a movement for each so every balance can be explained. */
export function saveFundBalances(db: Db, before: Fund[], after: Fund[], reason: string, who: Person, refs: MovementRefs = {}): void {
  for (const fund of after) {
    const old = before.find((f) => f.id === fund.id);
    if (old && old.contributedThrough !== fund.contributedThrough) {
      db.prepare('UPDATE funds SET contributed_through = ? WHERE id = ?').run(fund.contributedThrough, fund.id);
    }
    const change = fund.balanceCents - (old?.balanceCents ?? 0);
    if (change === 0) continue;
    db.prepare('UPDATE funds SET balance_cents = ? WHERE id = ?').run(fund.balanceCents, fund.id);
    db.prepare(`INSERT INTO fund_movements (id, fund_id, amount_cents, reason, session_id, payment_id, moved_on, moved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), fund.id, change, reason, refs.sessionId ?? null, refs.paymentId ?? null, todayFor(db), who.id);
  }
}

/** The same, for money that really moves in or out of the accounts, so their balances move with it. */
export function moveFundMoney(db: Db, before: Fund[], after: Fund[], reason: string, who: Person, refs: MovementRefs = {}): void {
  saveFundBalances(db, before, after, reason, who, refs);
  for (const fund of after) {
    const change = fund.balanceCents - before.find((f) => f.id === fund.id)!.balanceCents;
    if (change !== 0) db.prepare('UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?').run(change, fund.accountId);
  }
}

/** Notes that money went from one account to another. Leave out an account for checking. */
export function recordTransfer(db: Db, who: Person, t: { from?: string; to?: string; cents: number; reason: string; loads?: boolean }): void {
  const usual = billAccount(db)?.id ?? null;
  db.prepare('INSERT INTO transfers (id, from_account_id, to_account_id, amount_cents, reason, moved_on, moved_by, loads) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), t.from ?? usual, t.to ?? usual, t.cents, t.reason, todayFor(db), who.id, Number(t.loads ?? false));
}

export type Transfer = {
  id: string; movedOn: string; cents: number; reason: string; movedBy: string;
  /** null for checking, when it was not known which account pays the bills. */
  fromId: string | null; from: string | null; toId: string | null; to: string | null;
  /** 1 when savings paid a bill, so the money left the accounts for good. */
  paid: number;
  /** Whether it has left checking, 0 or 1. null when it did not come from checking. */
  cleared: number | null;
};
/** Everything that left or reached an account other than ordinary payments from checking, newest first. */
export const readTransfers = (db: Db): Transfer[] => db.prepare(`
  SELECT t.*, a.name AS "from", b.name AS "to", p.name AS movedBy FROM (
    SELECT rowid AS n, id, moved_on AS movedOn, amount_cents AS cents, reason, moved_by, from_account_id AS fromId, to_account_id AS toId, 0 AS paid,
      CASE WHEN ${isFromChecking('transfers')} THEN cleared END AS cleared FROM transfers
    UNION ALL
    SELECT rowid, id, paid_on, from_fund_cents, label, paid_by, from_account_id, NULL, 1, NULL FROM payments WHERE from_fund_cents > 0 AND from_account_id IS NOT NULL
  ) t JOIN people p ON p.id = t.moved_by LEFT JOIN accounts a ON a.id = t.fromId LEFT JOIN accounts b ON b.id = t.toId
  ORDER BY t.movedOn DESC, t.paid, t.n DESC`).all() as Transfer[];

export type BillInput = {
  name: string; category: string | null; website: string | null; phone: string | null; notes: string | null;
  autopay: boolean; priority: Bill['priority']; everyMonths: number | null; nextDue: string | null; dueDay: number;
  expectedCents: number; amountIsEstimate: boolean; balanceCents: number | null; paidFrom: Bill['paidFrom'];
  saveAhead: boolean; heldIn: string | null; leadDays: number[]; consequence: Consequence | null;
  /** Every week or every two weeks, with `everyMonths` null. */
  everyWeeks?: Bill['everyWeeks'];
  /** Left out, it stays as it was. */
  subscription?: boolean;
};

/** What someone said about savings that are to be held in another account: they moved the money at the bank, or it was there all along. */
export type SavingsMove = 'moved' | 'already';

/** Holds a savings item in another account. Its money must be accounted for, so this never leaves an account with more labels than money without asking. */
export function holdFundIn(db: Db, who: Person, fund: Fund, accountId: string, savingsMove: SavingsMove | undefined): void {
  if (fund.accountId === accountId) return;
  const { progress } = (db.prepare("SELECT progress FROM sessions WHERE status = 'active'").get() ?? {}) as { progress?: string };
  if (progress && JSON.parse(progress).plan) throw new UserError('Finish the open bill session first. It has already worked out what goes to each account.', 409);
  moveBetweenAccounts(db, who, fund.accountId, accountId, fund.balanceCents, savingsMove, `Savings for ${fund.label}`);
  db.prepare('UPDATE funds SET account_id = ? WHERE id = ?').run(accountId, fund.id);
}
/** Changes both balances when the money was really moved. */
export function moveBetweenAccounts(db: Db, who: Person, from: string, to: string, cents: number, savingsMove: SavingsMove | undefined, reason: string): void {
  if (from === to || cents === 0) return;
  const name = (id: string) => (db.prepare('SELECT name FROM accounts WHERE id = ?').get(id) as { name: string }).name;
  if (!savingsMove) throw new UserError(`Say whether the ${formatMoney(cents)} has been moved from "${name(from)}" to "${name(to)}"`);
  if (savingsMove === 'already') return;
  db.prepare('UPDATE accounts SET balance_cents = balance_cents - ? WHERE id = ?').run(cents, from);
  db.prepare('UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?').run(cents, to);
  recordTransfer(db, who, { from, to, cents, reason });
  audit(db, who, 'savings_moved', `Moved ${formatMoney(cents)} from the account "${name(from)}" to "${name(to)}"`);
}

/** `savingsMove` is needed only when savings that hold money go to another account. */
export function writeBill(db: Db, who: Person, id: string | null, b: BillInput, savingsMove?: SavingsMove): string {
  const billId = id ?? randomUUID();
  const values = {
    id: billId, name: b.name, category: b.category, website: b.website, phone: b.phone, notes: b.notes, autopay: Number(b.autopay),
    priority: b.priority, every_months: b.everyMonths, every_weeks: b.everyWeeks ?? null, next_due: b.nextDue, due_day: b.dueDay, expected_cents: b.expectedCents,
    amount_is_estimate: Number(b.amountIsEstimate), balance_cents: b.balanceCents, paid_from: b.paidFrom,
    save_ahead: Number(b.saveAhead), lead_days: JSON.stringify(b.leadDays), consequence: b.consequence,
    ...(b.subscription !== undefined && { is_subscription: Number(b.subscription) }),
  };
  const columns = Object.keys(values);
  if (id === null) {
    db.prepare(`INSERT INTO bills (${columns.join(', ')}, start_date) VALUES (${columns.map((c) => `@${c}`).join(', ')}, @start)`)
      .run({ ...values, start: b.nextDue !== null && b.nextDue < todayFor(db) ? b.nextDue : todayFor(db) });
  } else {
    // A part payment belongs to the due date it was made for.
    db.prepare(`UPDATE bills SET ${columns.map((c) => `${c} = @${c}`).join(', ')},
      part_paid_cents = CASE WHEN next_due IS @next_due THEN part_paid_cents ELSE 0 END,
      start_date = min(start_date, coalesce(@next_due, start_date)) WHERE id = @id`).run(values);
  }
  const fund = readFunds(db).find((f) => f.billId === billId);
  if (b.saveAhead) {
    if (b.heldIn === null) throw new UserError('Choose where the savings for this bill are held');
    if (fund) {
      holdFundIn(db, who, fund, b.heldIn, savingsMove);
      db.prepare('UPDATE funds SET label = ? WHERE id = ?').run(b.name, fund.id);
    } else db.prepare("INSERT INTO funds (id, label, kind, bill_id, account_id) VALUES (?, ?, 'bill', ?, ?)").run(randomUUID(), b.name, billId, b.heldIn);
  }
  return billId;
}
