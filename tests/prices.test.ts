import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addMonths, priceRise, recentAmount } from '../src/money/index.ts';
import { billInput, testServer } from './server.ts';

/** One payment on the 3rd of each month, ending in December 2030. */
const monthly = (...cents: number[]) => cents.map((c, i) => ({ paidOn: `${addMonths('2030-12', i + 1 - cents.length)}-03`, cents: c }));
const today = '2030-12-20';
const rise = (cents: number[]) => priceRise(monthly(...cents), 1, today);

describe('price increases', () => {
  it('sees a steady price jump at the first higher payment, and when it began', () => {
    expect(rise([1_549, 1_549, 1_549, 1_799])).toEqual({ fromCents: 1_549, toCents: 1_799, since: '2030-12-03', kind: 'jump' });
    expect(rise([1_549, 1_549, 1_549, 1_799, 1_799, 1_799])).toMatchObject({ since: '2030-10-03' });
  });
  it('says nothing about small rises, drops, zeros, or two months paid at once', () => {
    for (const cents of [[5_000, 5_000, 5_000, 5_200], [500, 500, 500, 590], [5_000, 5_000, 5_000, 4_000], [5_000, 5_000, 5_000, 0], [5_000, 5_000, 5_000, 10_000], [5_000, 9_000], []]) {
      expect(rise(cents), String(cents)).toBeNull();
    }
  });
  it('takes an exact double or triple as a new price only after two payments in a row', () => {
    expect(rise([1_000, 1_000, 1_000, 2_000])).toBeNull();
    expect(rise([1_000, 1_000, 1_000, 2_000, 1_000])).toBeNull();
    expect(rise([1_000, 1_000, 1_000, 2_000, 2_000])).toEqual({ fromCents: 1_000, toCents: 2_000, since: '2030-11-03', kind: 'jump' });
    expect(rise([1_000, 1_000, 1_000, 3_000, 3_000, 3_000])).toMatchObject({ toCents: 3_000, since: '2030-10-03' });
    // Someone who now pays two months at once, every other month, still pays the same price.
    const on = (paidOn: string, cents: number) => ({ paidOn, cents });
    const everyOther = [on('2030-04-03', 1_000), on('2030-05-03', 1_000), on('2030-06-03', 1_000), on('2030-08-03', 2_000), on('2030-10-03', 2_000), on('2030-12-03', 2_000)];
    expect(priceRise(everyOther, 1, today)).toBeNull();
  });
  it('sees a yearly bill that doubled once the second year is paid', () => {
    const paid = [{ paidOn: '2028-12-03', cents: 5_000 }, { paidOn: '2029-12-03', cents: 10_000 }];
    expect(priceRise(paid, 12, '2029-12-20')).toBeNull();
    expect(priceRise([...paid, { paidOn: '2030-12-03', cents: 10_000 }], 12, today)).toMatchObject({ fromCents: 5_000, toCents: 10_000, since: '2029-12-03' });
  });
  it('compares a bill that changes with the same time a year ago, so a cold month is not an increase', () => {
    const year = [9_000, 8_000, 6_000, 5_000, 4_000, 4_100, 4_200, 4_000, 5_000, 6_000, 7_000, 9_000];
    expect(rise([...year, ...year])).toBeNull();
    expect(rise([...year, ...year.map((c) => (c * 11) / 10)])).toEqual({ fromCents: 7_000, toCents: 7_700, since: '2029-10-03', kind: 'year' });
  });
  it('sees four payments that each went up when there is no year to compare', () => {
    expect(rise([5_000, 5_200, 5_500, 6_100])).toEqual({ fromCents: 5_000, toCents: 6_100, since: '2030-09-03', kind: 'climb' });
    expect(rise([5_000, 5_600, 5_500, 6_100])).toBeNull();
  });
  it('compares a yearly bill with the last one, and forgets old news', () => {
    const paid = [{ paidOn: '2029-12-03', cents: 60_000 }, { paidOn: '2030-12-03', cents: 66_000 }];
    expect(priceRise(paid, 12, today)).toMatchObject({ fromCents: 60_000, toCents: 66_000, kind: 'jump' });
    expect(priceRise(paid, 12, '2032-01-01')).toBeNull();
    expect(priceRise(paid, 1, today)).toBeNull();
  });
  it('takes the middle of the last three payments as the recent amount', () => {
    expect(recentAmount(monthly(1_000, 5_000, 20_000, 5_200))).toBe(5_200);
    expect(recentAmount(monthly(5_000, 0, 5_200))).toBeNull();
  });
});

describe('prices and months on the server', () => {
  let s: ReturnType<typeof testServer>;
  beforeEach(async () => { s = testServer(); await s.setup(); });
  afterEach(() => s.close());
  const pay = (billId: string, dates: Array<[string, number]>) => {
    const who = (s.db.prepare('SELECT id FROM people').get() as { id: string }).id;
    for (const [on, cents] of dates) s.db.prepare(`INSERT INTO payments (id, bill_id, label, amount_cents, from_fund_cents, source, paid_on, paid_by, cleared)
      VALUES (?, ?, 'Sample', ?, 0, 'checking', ?, ?, 1)`).run(`${billId}${on}`, billId, cents, on, who);
  };
  it('tells once about a rise, until it goes higher still', async () => {
    const state = await s.ok('POST', '/api/bills', billInput({ name: 'Sample music' }));
    const [{ id }, thisMonth] = [state.bills[0]!, state.today.slice(0, 7)];
    const on = (ago: number) => `${addMonths(thisMonth, -ago)}-01`;
    pay(id, [[on(4), 1_000], [on(3), 1_000], [on(2), 1_000], [on(1), 1_200]]);
    expect((await s.ok('GET', '/api/state')).prices).toMatchObject([{ billId: id, rise: { fromCents: 1_000, toCents: 1_200 }, recentCents: 1_000 }]);
    expect((await s.ok('POST', `/api/bills/${id}/price-seen`)).prices[0]!.rise).toBeNull();
    // Pressing it again on another phone does no harm.
    await s.ok('POST', `/api/bills/${id}/price-seen`);
    pay(id, [[on(0), 1_500]]);
    s.db.prepare('UPDATE payments SET amount_cents = 1000 WHERE amount_cents = 1200').run();
    expect((await s.ok('GET', '/api/state')).prices[0]!.rise).toMatchObject({ toCents: 1_500 });
    expect((await s.ok('POST', '/api/not-paying', { billIds: [id], cardIds: [], choice: { mode: 'none' } })).prices).toEqual([]);
  });
  it('totals each finished month, and says when balances were not kept', async () => {
    const who = (s.db.prepare('SELECT id FROM people').get() as { id: string }).id;
    const add = s.db.prepare("INSERT INTO sessions (id, month, status, started_by, started_at, completed_at, progress) VALUES (?, ?, 'completed', ?, '2030-01-03', '2030-01-03', ?)");
    add.run('a', '2030-01', who, '{}');
    add.run('b', '2030-02', who, JSON.stringify({ finished: { goals: [{ balanceCents: 700 }, { balanceCents: 300 }], cards: [{ balanceCents: 5_000 }] } }));
    const row = s.db.prepare(`INSERT INTO payments (id, session_id, label, amount_cents, from_fund_cents, source, paid_on, paid_by, cleared) VALUES (?, ?, 'x', ?, 0, 'checking', ?, ?, 1)`);
    // Paid in the February session, on the last day of January.
    row.run('1', 'b', 2_000, '2030-01-31', who);
    row.run('2', null, 500, '2030-01-20', who);
    expect((await s.send('GET', '/api/months')).json()).toEqual([
      { month: '2030-01', paidCents: 500, savedCents: null, owedCents: null }, { month: '2030-02', paidCents: 2_000, savedCents: 1_000, owedCents: 5_000 },
    ]);
  });
  it('counts a bill as a subscription only when someone says so', async () => {
    await s.ok('POST', '/api/bills', billInput({ name: 'Music' }));
    const { bills } = await s.ok('POST', '/api/bills', billInput({ name: 'Power' }));
    expect(bills.map((b) => b.subscription)).toEqual([false, false]);
    const [music, power] = bills.map((b) => b.id) as [string, string];
    const marked = (state: { bills: Array<{ name: string; subscription: boolean }> }) => state.bills.filter((b) => b.subscription).map((b) => b.name);
    expect(marked(await s.ok('PUT', '/api/subscriptions', { billIds: [music] }))).toEqual(['Music']);
    // Editing a bill without mentioning it leaves the mark alone.
    expect(marked(await s.ok('PUT', `/api/bills/${music}`, billInput({ name: 'Music', expectedCents: 900 })))).toEqual(['Music']);
    expect(marked(await s.ok('PUT', `/api/bills/${power}`, billInput({ name: 'Power', subscription: true })))).toEqual(['Music', 'Power']);
    expect(marked(await s.ok('PUT', '/api/subscriptions', { billIds: [] }))).toEqual([]);
    expect((await s.send('PUT', '/api/subscriptions', { billIds: ['nope'] })).statusCode).toBeGreaterThanOrEqual(400);
  });
  it('keeps the note for whoever takes over, without copying it into the history', async () => {
    expect((await s.ok('PUT', '/api/handover-note', { note: ' Call Sam first ' })).settings.handoverNote).toBe('Call Sam first');
    expect((await s.send('GET', '/api/audit')).body).not.toContain('Call Sam');
    expect((await s.ok('PUT', '/api/handover-note', { note: null })).settings.handoverNote).toBeNull();
  });
});
