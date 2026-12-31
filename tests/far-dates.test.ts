import { afterEach, beforeEach, expect, it } from 'vitest';
import { addDays, assertDate, markPaidOutside, rollForward } from '../src/money/index.ts';
import type { AppState } from '../src/server/store.ts';
import { bill } from './helpers.ts';
import { billInput, testServer } from './server.ts';

/** Someone who means "for ever" may well type the last year a date can have. */
const FOR_EVER = '9999-12-31';
let s: ReturnType<typeof testServer>;
let state: AppState;
beforeEach(async () => {
  s = testServer();
  await s.setup();
  state = await s.ok('POST', '/api/bills', billInput());
});
afterEach(() => s.close());

it('takes dates from 2000 to 2199 only', () => {
  for (const date of ['2000-01-01', '2028-02-29', '2199-12-31']) expect(() => assertDate(date)).not.toThrow();
  for (const date of ['1999-12-31', '0202-01-15', '2200-01-01', FOR_EVER]) expect(() => assertDate(date), date).toThrow('from 2000 to 2199');
  expect(() => assertDate('2030-02-31')).toThrow('Not a real date');
  // Records from before this rule are still read.
  expect(addDays('9999-01-01', 7)).toBe('9999-01-08');
});

it('refuses a far-off date for a pause and for bills paid already, and changes nothing', async () => {
  const [{ id }] = state.bills as [AppState['bills'][number]];
  for (const [url, payload] of [
    ['/api/not-paying', { billIds: [id], cardIds: [], choice: { mode: 'paused', until: FOR_EVER } }],
    [`/api/bills/${id}/already-paid`, { upTo: FOR_EVER }],
    ['/api/bills', billInput({ name: 'Another', nextDue: FOR_EVER })],
  ] as const) {
    const res = await s.send('POST', url, payload);
    expect(res.statusCode, url).toBe(400);
    expect(res.json().message, url).toContain('from 2000 to 2199');
  }
  expect((await s.ok('GET', '/api/state')).bills).toEqual(state.bills);
  expect((await s.ok('POST', '/api/not-paying', { billIds: [id], cardIds: [], choice: { mode: 'paused', until: '2199-12-31' } })).bills[0]!.notPaying!.until).toBe('2199-12-31');
});

it('still opens when such a pause was saved by an earlier version, and it can be put right', async () => {
  const { id } = state.bills[0]!;
  await s.ok('POST', '/api/not-paying', { billIds: [id], cardIds: [], choice: { mode: 'paused', until: '2031-01-01' } });
  s.db.prepare('UPDATE not_paying SET until = ?').run(FOR_EVER);
  expect((await s.ok('GET', '/api/state')).bills[0]!.notPaying!.until).toBe(FOR_EVER);
  expect((await s.send('GET', '/api/calendar.ics')).statusCode).toBe(200);
  expect((await s.ok('POST', '/api/not-paying', { billIds: [id], cardIds: [], choice: { mode: 'paused', until: '2031-01-01' } })).bills[0]!.notPaying!.until).toBe('2031-01-01');
});

it('always comes to an end when stepping through due dates', () => {
  for (const often of [{ everyMonths: 1 }, { everyMonths: 12 }, { everyMonths: null, everyWeeks: 1 as const }]) {
    expect(rollForward(bill({ ...often, nextDue: '9998-12-15' }), FOR_EVER)! > '9998-12-15').toBe(true);
  }
  expect(markPaidOutside(bill(), '2030-03-01').nextDue).toBe('2030-03-15');
});
