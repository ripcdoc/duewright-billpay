import { randomUUID } from 'node:crypto';
import { addMonths, dateInMonth, DEFAULT_LEAD_DAYS, monthOf } from '../money/index.ts';
import type { Person } from './auth.ts';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';
import { readCards, readFunds, refreshCardDue, saveFundBalances, setSetting, todayFor, writeBill } from './store.ts';
import type { BillInput } from './store.ts';

/** Every table with household records. People, settings and sign-ins are not touched. Children come before parents. */
const HOUSEHOLD_TABLES = [
  'pushes_sent', 'snoozes', 'account_events', 'tasks', 'fund_movements', 'transfers', 'bill_notes', 'skips', 'payments', 'sessions', 'month_plans', 'funds', 'debt_items', 'not_paying',
  'bills', 'cards', 'accounts',
];
const isEmpty = (db: Db) => ['bills', 'cards', 'accounts', 'sessions'].every((t) => !db.prepare(`SELECT 1 FROM ${t}`).get());

/** An invented household, for trying things out. Only into an empty app, so it never mixes with real records. */
export function addSampleData(db: Db, me: Person): void {
  if (!isEmpty(db)) throw new UserError('Sample data can only be added while there are no bills, cards or accounts yet');
  const month = monthOf(todayFor(db));
  const due = (ahead: number, day: number) => dateInMonth(addMonths(month, ahead), day);
  const [savings, vault, checking] = [randomUUID(), randomUUID(), randomUUID()];
  const account = db.prepare('INSERT INTO accounts (id, name, type, balance_cents, balance_on) VALUES (?, ?, ?, ?, ?)');
  account.run(checking, 'Sample checking', 'checking', 0, null);
  account.run(savings, 'Sample savings', 'savings', 95_000, todayFor(db));
  account.run(vault, 'Sample vault', 'vault', 12_000, todayFor(db));
  const base: BillInput = {
    name: '', category: null, website: 'https://example.com', phone: null, notes: null, autopay: false, priority: 'required', everyMonths: 1, nextDue: null,
    dueDay: 1, expectedCents: 0, amountIsEstimate: true, balanceCents: null, paidFrom: 'checking', saveAhead: false, heldIn: null,
    leadDays: [...DEFAULT_LEAD_DAYS.monthly], consequence: null,
  };
  const add = (over: Partial<BillInput>, ahead: number | null, day = 1) =>
    writeBill(db, me, null, { ...base, ...over, nextDue: ahead === null ? null : due(ahead, day), dueDay: day });
  const big = { saveAhead: true, heldIn: savings, leadDays: [...DEFAULT_LEAD_DAYS.other] };
  add({ name: 'Sample power', priority: 'survival', expectedCents: 8_500, consequence: 'shutoff' }, 1, 18);
  add({ name: 'Sample water', priority: 'survival', expectedCents: 4_200, website: null, phone: '555-0100', consequence: 'shutoff' }, 1, 22);
  add({ name: 'Sample internet', expectedCents: 5_500, amountIsEstimate: false, autopay: true }, 1, 12);
  add({ name: 'Sample car insurance', everyMonths: 6, expectedCents: 60_000, ...big }, 4, 20);
  add({ name: 'Sample property tax', everyMonths: 12, expectedCents: 48_000, consequence: 'taxClaim', ...big }, 7, 31);
  add({ name: 'Sample clinic', priority: 'flexible', everyMonths: null, balanceCents: 24_000 }, null);
  db.prepare('INSERT INTO cards (id, name, balance_cents, minimum_cents, apr_basis_points) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), 'Sample blue card', 42_000, 3_500, 2_499);
  db.prepare('INSERT INTO cards (id, name, balance_cents, minimum_cents, apr_basis_points) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), 'Sample green card', 15_000, 2_500, 1_999);
  db.prepare('UPDATE cards SET due_day = 21').run();
  for (const c of readCards(db)) refreshCardDue(db, c.id);
  const fund = db.prepare('INSERT INTO funds (id, label, kind, account_id, target_cents) VALUES (?, ?, ?, ?, ?)');
  fund.run(randomUUID(), 'Emergency fund', 'emergency', savings, 100_000);
  fund.run(randomUUID(), 'Unexpected expenses', 'unexpected', vault, null);
  const amounts: Record<string, number> = { 'Emergency fund': 50_000, 'Unexpected expenses': 12_000, 'Sample car insurance': 25_000, 'Sample property tax': 20_000 };
  const funds = readFunds(db);
  saveFundBalances(db, funds, funds.map((f) => ({ ...f, balanceCents: amounts[f.label] ?? 0 })), 'Sample data', me);
  db.prepare('INSERT INTO tasks (id, name, notes, next_due, due_day, every_months) VALUES (?, ?, ?, ?, ?, 12)')
    .run(randomUUID(), 'Sample yearly form', 'An example of a job that is not a bill.', due(1, 10), 10);
  db.prepare("UPDATE plans SET living_cents = 40000, unexpected_cents = 2500, emergency_cents = 2500 WHERE id = 'normal'").run();
  setSetting(db, 'sampleData', todayFor(db));
}

/** Clears every household record. Only offered while sample data is loaded, and a backup is made first. */
export function removeSampleData(db: Db): void {
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'sampleData'").get()) throw new UserError('There is no sample data to remove');
  for (const table of HOUSEHOLD_TABLES) db.prepare(`DELETE FROM ${table}`).run();
  db.prepare("DELETE FROM plans WHERE id NOT IN ('normal', 'december', 'tight')").run();
  db.prepare('UPDATE plans SET living_cents = 0, holiday_cents = 0, unexpected_cents = 0, emergency_cents = 0, extra_card_cents = 0').run();
  db.prepare("DELETE FROM settings WHERE key IN ('sampleData', 'cardOrder', 'cardDebtStart', 'emergencyRefill')").run();
}
