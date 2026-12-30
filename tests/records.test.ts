import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toCsv } from '../src/web/csv.ts';
import { findPayments, monthsOf, placeOf, yearsOf, yearTotals } from '../src/web/records.ts';
import type { Paid } from '../src/web/records.ts';
import { testServer } from './server.ts';

const paid = (over: Partial<Paid>): Paid => ({
  id: 'x', key: 'bill:power', label: 'Sample power', amountCents: 5_000, paidOn: '2030-01-05', paidBy: 'Alex', confirmation: null, note: null, cleared: 1, month: '2030-01', payerId: 'a', inOpenSession: 0, paidFrom: null, source: 'checking', fromFundCents: 0, savings: null, account: 'Checking', ...over,
});
const rows = [
  paid({ paidOn: '2030-12-31', label: 'Sample electric', amountCents: 123_450, confirmation: 'OK-77' }),
  paid({ paidOn: '2030-03-20', amountCents: 1_000 }), paid({ paidOn: '2030-03-02', note: 'Late fee' }),
  paid({ paidOn: '2030-02-01', key: null, label: 'Tow truck' }), paid({ paidOn: '2030-02-09', key: null, label: 'tow truck ' }),
  paid({ paidOn: '2029-12-30', amountCents: 0 }),
];

describe('looking through payments', () => {
  it('finds by name, amount, confirmation, note and date', () => {
    const find = (words: string, from = '', to = '') => findPayments(rows, words, from, to).length;
    expect([find(''), find('tow'), find('$1,234.50'), find('ok-77'), find('late sample'), find('nothing')]).toEqual([6, 2, 1, 1, 1, 0]);
    expect([find('', '2030-03-02', '2030-03-20'), find('', '2030-12-31'), find('', '', '2029-12-30')]).toEqual([2, 1, 1]);
  });
  it('names where every payment came from, and finds it by that name', () => {
    const vault = { source: 'savings', savings: 'Vault', fromFundCents: 5_000 };
    const from = [paid({}), paid({ account: 'Prepaid' }), paid({ source: 'other', account: null }), paid(vault), paid({ ...vault, savings: null }), paid({ account: null })];
    expect(from.map(placeOf)).toEqual(['Checking', 'Prepaid', 'an untracked account', 'Vault', 'savings', 'checking']);
    expect(placeOf(paid({ ...vault, source: 'checking', fromFundCents: 2_000 }))).toBe('Vault ($20.00) and Checking ($30.00)');
    expect(placeOf(paid({ ...vault, source: 'other', account: null, fromFundCents: 2_000 }))).toBe('Vault ($20.00) and an untracked account ($30.00)');
    expect([findPayments(from, 'prepaid', '', '').length, findPayments(from, 'untracked', '', '').length]).toEqual([1, 1]);
  });
  it('adds up a year for each biller, even one that was renamed', () => {
    expect(yearTotals(rows, '2030')).toEqual([
      { key: 'bill:power', label: 'Sample electric', cents: 129_450, times: 3 }, { key: null, label: 'Tow truck', cents: 10_000, times: 2 },
    ]);
    expect(yearsOf(rows)).toEqual(['2030', '2029']);
  });
  it('tells a month with nothing recorded from a month with nothing due', () => {
    const [year, before] = [monthsOf(rows, 'bill:power', '2030'), monthsOf(rows, 'bill:power', '2029')];
    expect([year[0], year[2], year[11]]).toEqual([null, 6_000, 123_450]);
    expect([before[11], before[0]]).toEqual([0, null]);
  });
});

it('writes a spreadsheet that keeps commas and quotes, and never runs text as a formula', () => {
  expect(toCsv([['Name', 'Amount'], ['Smith, "Al"', -12.5], ['=HYPERLINK("x")', null]]))
    .toBe('\uFEFFName,Amount\r\n"Smith, ""Al""",-12.5\r\n"\'=HYPERLINK(""x"")",\r\n');
});

describe('things to look into', () => {
  let s: ReturnType<typeof testServer>;
  beforeEach(async () => { s = testServer(); await s.setup(); });
  afterEach(() => s.close());
  it('stay on the list until someone deals with them, and stay in the history', async () => {
    const state = await s.ok('POST', '/api/follow-ups', { note: ' Odd letter from the county ' });
    expect(state.followUps).toMatchObject([{ note: 'Odd letter from the county', addedBy: 'Alex' }]);
    const url = `/api/follow-ups/${state.followUps[0]!.id}/done`;
    expect((await s.ok('POST', url)).followUps).toEqual([]);
    expect((await s.send('POST', url)).statusCode).toBe(404);
    expect((await s.send('GET', '/api/audit')).body).toContain('Looked into: Odd letter');
  });
  it('a card keeps its limit when an older screen saves it without one', async () => {
    const card = { name: 'Blue', lastFour: null, website: null, phone: null, balanceCents: 100, minimumCents: 0, aprBasisPoints: null, dueDay: null };
    const { id } = (await s.ok('POST', '/api/cards', { ...card, limitCents: 50_000 })).cards[0]!;
    expect((await s.ok('PUT', `/api/cards/${id}`, card)).cards[0]!.limitCents).toBe(50_000);
    expect((await s.ok('PUT', `/api/cards/${id}`, { ...card, limitCents: null })).cards[0]!.limitCents).toBeNull();
  });
});
