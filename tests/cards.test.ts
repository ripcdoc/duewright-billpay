import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activeCardDue, addDays, addMonths, cardDueAfterPayment, cardDueFrom, cardDuePaid, cardReminders, dateInMonth, dayOf, monthOf } from '../src/money/index.ts';
import { openDatabase } from '../src/server/db.ts';
import { migrations } from '../src/server/migrations.ts';
import { readCards } from '../src/server/store.ts';
import { card } from './helpers.ts';
import { testServer } from './server.ts';

const due = (over = {}) => card({ dueDay: 25, nextDue: '2030-01-25', ...over });

describe('card due dates', () => {
  it('finds the next due day, also in short months', () => {
    expect(cardDueFrom(25, '2030-01-25')).toBe('2030-01-25');
    expect(cardDueFrom(25, '2030-01-26')).toBe('2030-02-25');
    expect(cardDueFrom(31, '2030-02-01')).toBe('2030-02-28');
  });
  it('moves on after the minimum is paid, once per month', () => {
    const paid = cardDueAfterPayment(due(), 2_500, '2030-01-03');
    expect(paid).toBe('2030-02-25');
    // Extra money later in January must not hide the February date.
    expect(cardDueAfterPayment(due({ nextDue: paid }), 9_000, '2030-01-10')).toBe('2030-02-25');
    expect(cardDueAfterPayment(due({ nextDue: paid }), 2_500, '2030-02-03')).toBe('2030-03-25');
  });
  it('stays due when less than the minimum is paid', () => {
    expect(cardDueAfterPayment(due(), 2_499, '2030-01-03')).toBe('2030-01-25');
  });
  it('asks once after several missed months', () => {
    expect(cardDueAfterPayment(due({ nextDue: '2029-10-25' }), 2_500, '2030-01-03')).toBe('2030-01-25');
    expect(cardDuePaid(due(), '2030-01-20')).toBe('2030-02-25');
  });
  it('is quiet when nothing is owed, no day is known, or it is not being paid', () => {
    const choice = { decidedBy: 'Alex', decidedOn: '2030-01-01' };
    expect(activeCardDue(due({ balanceCents: 0 }))).toBeNull();
    expect(activeCardDue(card())).toBeNull();
    expect(activeCardDue(due({ notPaying: { mode: 'none', ...choice } }))).toBeNull();
    const paused = due({ notPaying: { mode: 'paused', until: '2030-03-01', ...choice } });
    expect(cardReminders([paused], [7], '2030-02-20')).toEqual([]);
    expect(cardReminders([paused], [7], '2030-03-20')).toMatchObject([{ date: '2030-03-25', daysLeft: 5 }]);
  });
  it('reminds from the lead day, and says when it is late', () => {
    expect(cardReminders([due()], [7], '2030-01-17')).toEqual([]);
    expect(cardReminders([due()], [7, 2], '2030-01-18')).toMatchObject([{ kind: 'cardDue', daysLeft: 7, leadDays: 7 }]);
    expect(cardReminders([due()], [7, 2], '2030-01-24')).toMatchObject([{ daysLeft: 1, leadDays: 2 }]);
    expect(cardReminders([due()], [], '2030-01-27')).toMatchObject([{ daysLeft: -2, leadDays: null }]);
  });
});

describe('card due dates on the server', () => {
  let s: ReturnType<typeof testServer>;
  beforeEach(async () => { s = testServer(); await s.setup(); });
  afterEach(() => s.close());
  const input = (over = {}) => ({ name: 'Blue', lastFour: null, website: null, phone: null, balanceCents: 30_000, minimumCents: 2_500, aprBasisPoints: 2_000, dueDay: null as number | null, ...over });
  const mine = (state: { reminders: Array<{ kind: string }> }) => state.reminders.filter((r) => r.kind === 'cardDue');

  it('reminds until the minimum is recorded, and never starts overdue', async () => {
    let state = await s.ok('GET', '/api/state');
    const { today, me } = state;
    const soon = addDays(today, 3);
    state = await s.ok('POST', '/api/cards', input({ dueDay: dayOf(soon) }));
    const { id } = state.cards[0]!;
    expect(state.cards[0]!.nextDue).toBe(soon);
    expect(mine(state)).toHaveLength(1);
    state = await s.ok('POST', '/api/pay', { id: 'a'.repeat(32), key: `card:${id}`, amountCents: 2_500, paidOn: today, payerId: me.id, confirmation: null, duesCovered: 1 });
    expect(mine(state)).toEqual([]);
    expect(state.cards[0]!.nextDue).toBe(cardDueFrom(dayOf(soon), addDays(soon, 1)));

    s.db.prepare('UPDATE cards SET next_due = ?').run(addDays(today, -2));
    expect(mine(await s.ok('GET', '/api/state'))).toMatchObject([{ daysLeft: -2 }]);
    state = await s.ok('POST', `/api/cards/${id}/already-paid`);
    expect(state.cards[0]!.nextDue! > today).toBe(true);

    // A cleared card that is used again later starts fresh.
    s.db.prepare('UPDATE cards SET next_due = ?, balance_cents = 0').run(addDays(today, -40));
    state = await s.ok('PUT', `/api/cards/${id}`, input({ dueDay: dayOf(soon), balanceCents: 1_000 }));
    expect(state.cards[0]!.nextDue).toBe(soon);
  });

  it('puts the date back when a session payment is taken back', async () => {
    let state = await s.ok('GET', '/api/state');
    const soon = addDays(state.today, 3);
    state = await s.ok('POST', '/api/cards', input({ dueDay: dayOf(soon) }));
    const key = `card:${state.cards[0]!.id}`;
    const payerId = state.me.id;
    await s.ok('POST', '/api/session', { month: state.nextSession, payerId });
    await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents: 100_000 });
    await s.ok('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: false });
    state = await s.ok('POST', '/api/pay', { id: 'b'.repeat(32), key, amountCents: 2_500, paidOn: state.today, payerId, confirmation: null, duesCovered: 1 });
    expect(state.cards[0]!.nextDue).not.toBe(soon);
    state = await s.ok('POST', '/api/session/undo', { key });
    expect(state.cards[0]).toMatchObject({ nextDue: soon, balanceCents: 30_000 });
  });
});

it('gives cards from 0.9 a due date from today on when the database is upgraded', () => {
  const folder = mkdtempSync(join(tmpdir(), 'duewright-'));
  const file = join(folder, 'test.db');
  const old = openDatabase(file, migrations.filter((m) => m.version <= 4));
  for (const day of [1, 15, 28, 31]) old.prepare('INSERT INTO cards (id, name, due_day) VALUES (?, ?, ?)').run(`c${day}`, `Card ${day}`, day);
  old.prepare("INSERT INTO cards (id, name) VALUES ('none', 'No day')").run();
  old.close();
  const db = openDatabase(file);
  const today = new Date().toISOString().slice(0, 10);
  for (const c of readCards(db)) {
    const thisMonth = c.dueDay && dateInMonth(monthOf(today), c.dueDay);
    expect(c.nextDue).toBe(!c.dueDay ? null : thisMonth! >= today ? thisMonth : dateInMonth(addMonths(monthOf(today), 1), c.dueDay));
  }
  db.close();
  rmSync(folder, { recursive: true });
});
