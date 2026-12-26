import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addDays, addMonths, allocate, assertSchedule, contributionFor, dateInMonth, monthOf, nextSession, payingSession, planForSession, sessionAfter, sessionBefore, sessionsBetween,
} from '../src/money/index.ts';
import type { PaySchedule, SeveralPaydays } from '../src/money/index.ts';
import type { AppState } from '../src/server/store.ts';
import { bill, card, fund, input, plan } from './helpers.ts';
import { billInput, testServer } from './server.ts';

const twice: PaySchedule = { days: [1, 15] };
const biweekly: PaySchedule = { everyWeeks: 2, from: '2030-01-04' };
const weekly: PaySchedule = { everyWeeks: 1, from: '2030-01-04' };
const line = (r: ReturnType<typeof allocate>, label: string) => r.lines.find((l) => l.label === label);

describe('paydays', () => {
  it('pays each bill on the last payday on or before it is due', () => {
    expect(['2030-01-01', '2030-01-14', '2030-01-15', '2030-01-31', '2029-12-31'].map((d) => payingSession(d, twice)))
      .toEqual(['2030-01-01', '2030-01-01', '2030-01-15', '2030-01-15', '2029-12-15']);
    expect(['2030-01-17', '2030-01-18', '2030-01-03'].map((d) => payingSession(d, biweekly))).toEqual(['2030-01-04', '2030-01-18', '2029-12-21']);
    expect(payingSession('2030-01-15', 3)).toBe('2030-01');
  });
  it('uses the last day of a short month', () => {
    expect(sessionAfter('2030-02-15', { days: [15, 31] })).toBe('2030-02-28');
    expect(sessionBefore('2030-03-15', { days: [31, 15] })).toBe('2030-02-28');
    expect(sessionsBetween('2030-01-15', '2030-03-15', { days: [15, 31] })).toBe(4);
  });
  it('refuses paydays that could fall on the same day', () => {
    for (const days of [[1, 1], [30, 31], [28, 31]] as Array<[number, number]>) expect(() => assertSchedule({ days })).toThrow();
    expect(() => assertSchedule({ days: [15, 31] })).not.toThrow();
    expect(() => assertSchedule({ everyWeeks: 2, from: '2030-02-30' })).toThrow();
  });
  it('offers the nearest payday that is not done, also just after changing from once a month', () => {
    expect(nextSession('2030-01-16', twice, [])).toBe('2030-01-15');
    expect(nextSession('2030-01-10', twice, [])).toBe('2030-01-15');
    expect(nextSession('2030-01-16', twice, ['2030-01-15'])).toBe('2030-02-01');
    expect(nextSession('2030-01-16', twice, ['2030-01'])).toBe('2030-01-15');
    expect(nextSession('2030-01-16', 3, ['2030-01-15'])).toBe('2030-02');
  });
  it('covers every due date exactly once, whatever the schedule', () => {
    const schedules: SeveralPaydays[] = [twice, { days: [15, 31] }, biweekly, weekly] as SeveralPaydays[];
    for (const schedule of schedules) {
      for (let day = '2030-01-01'; day < '2031-01-10'; day = addDays(day, 1)) {
        const key = payingSession(day, schedule);
        expect(key <= day && day < sessionAfter(key, schedule), `${day} in ${key}`).toBe(true);
        expect(sessionBefore(sessionAfter(key, schedule), schedule)).toBe(key);
      }
    }
  });
});

describe('a payday\'s money', () => {
  const rent = bill({ id: 'rent', name: 'Rent', nextDue: '2030-02-01', dueDay: 1, expectedCents: 120_000 });
  const power = bill({ id: 'power', name: 'Power', nextDue: '2030-01-20', dueDay: 20, expectedCents: 8_000 });
  const share = (schedule: PaySchedule, over = {}) => planForSession(plan({ livingCents: 40_000, unexpectedCents: 0, emergencyCents: 0, ...over }), schedule);
  const mid = (over = {}) => input({ session: '2030-01-15', schedule: twice, checkingCents: 100_000, bills: [rent, power], plan: share(twice), paycheckCents: 100_000, ...over });

  it('gives each payday its share of the month', () => {
    expect(share(twice).livingCents).toBe(20_000);
    expect(share({ everyWeeks: 2, from: '2030-01-04' }).livingCents).toBe(18_462);
    expect(share(3).livingCents).toBe(40_000);
  });
  it('keeps back what the next paycheck will not cover, before any extra to cards', () => {
    // February 1 needs $1,200 rent and $200 living money, and a paycheck brings $1,000.
    const r = allocate(mid({ cards: [card({ dueDay: 5, nextDue: '2030-02-05', balanceCents: 90_000 })] }));
    expect(line(r, 'Kept for later paydays')).toMatchObject({ assignedCents: 42_500, unfundedCents: 0 });
    expect(line(r, 'Rent')).toBeUndefined();
    expect(r.byStep).toMatchObject({ required: 8_000, living: 20_000, nextPayday: 42_500, extraCard: 29_500 });
    expect(r.leftCents).toBe(0);
  });
  it('shows what it could not keep back, without calling the payday itself short', () => {
    const r = allocate(mid({ checkingCents: 50_000 }));
    expect(line(r, 'Kept for later paydays')).toMatchObject({ assignedCents: 22_000, unfundedCents: 18_000 });
    expect(r.shortfallCents).toBe(0);
  });
  it('keeps nothing back without a usual paycheck, once a month, or when the paycheck is enough', () => {
    for (const over of [{ paycheckCents: null }, { paycheckCents: 140_000 }]) expect(allocate(mid(over)).byStep.nextPayday).toBe(0);
    expect(allocate(input({ session: '2030-01', bills: [rent], paycheckCents: 10_000 })).byStep.nextPayday).toBe(0);
  });
  it('looks past the next payday when pay is weekly', () => {
    // Paydays January 4, 11, 18 and 25. The rent due February 1 is paid on February 1, four paychecks later.
    const r = allocate(input({ session: '2030-01-04', schedule: weekly, checkingCents: 40_000, bills: [{ ...rent, expectedCents: 190_000 }], plan: share(weekly, { livingCents: 0 }), paycheckCents: 40_000 }));
    expect(r.byStep.nextPayday).toBe(30_000);
  });
  it('splits saving ahead between the paydays that are left', () => {
    const tax = bill({ id: 'tax', everyMonths: 12, nextDue: '2030-04-10', dueDay: 10, expectedCents: 60_000, saveAhead: true });
    // January 15 to April 1: five paydays can save before the one that pays it.
    expect(contributionFor(tax, fund({ billId: 'tax' }), '2030-01-15', twice)).toMatchObject({ sessionsLeft: 5, amountCents: 12_000 });
  });
  it('pays a card minimum once, on the payday before it is due', () => {
    const cards = [card({ id: 'a', name: 'Early', dueDay: 5, nextDue: '2030-02-05' }), card({ id: 'b', name: 'Late', dueDay: 20, nextDue: '2030-01-20' }), card({ id: 'c', name: 'No day' })];
    const minimums = (session: string) => allocate(mid({ session, cards, bills: [] })).lines.filter((l) => l.kind === 'cardMinimum').map((l) => l.label);
    expect(minimums('2030-01-15')).toEqual(['Late']);
    expect(minimums('2030-02-01')).toEqual(['Early', 'Late', 'No day']);
    expect(minimums('2030-01-01')).toEqual(['No day']);
  });
});

describe('sessions on paydays', () => {
  let s: ReturnType<typeof testServer>;
  beforeEach(async () => { s = testServer(); await s.setup(); });
  afterEach(() => s.close());
  const set = (paydays: object | null, paycheckCents: number | null = null) =>
    s.ok('PUT', '/api/settings', { billDay: 3, timeZone: 'America/New_York', paydays, paycheckCents });
  const run = async (state: AppState, checkingCents: number) => {
    const month = state.nextSession;
    await s.ok('POST', '/api/session', { month, payerId: state.me.id });
    await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents });
    return s.ok('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: true });
  };

  it('runs one session for each payday in the same month and keeps the held money out of reach', async () => {
    let state = await s.ok('GET', '/api/state');
    const today = state.today;
    // Paid today and in two weeks. The big bill belongs to the next payday.
    state = await set({ everyWeeks: 2, from: today }, 50_000);
    expect(state.nextSession).toBe(today);
    const day = (n: number) => ({ nextDue: addDays(today, n), dueDay: Number(addDays(today, n).slice(8)) });
    await s.ok('POST', '/api/bills', billInput({ name: 'Soon', expectedCents: 5_000, ...day(3) }));
    await s.ok('POST', '/api/bills', billInput({ name: 'Rent', expectedCents: 90_000, ...day(16) }));
    state = await s.ok('POST', '/api/cards', { name: 'Blue', lastFour: null, website: null, phone: null, balanceCents: 200_000, minimumCents: 2_500, aprBasisPoints: 2_000, dueDay: day(20).dueDay });
    state = await run(state, 60_000);
    // $600: $50 for Soon, $425 held (Rent $900 and Blue's $25, less a $500 paycheck). The last $125 can go to the card.
    expect(state.session).toMatchObject({ month: today, heldCents: 42_500, leftCents: 12_500 });
    expect(state.session!.items!.map((i) => [i.label, i.suggestedCents, i.extraOnly ?? false])).toEqual([['Soon', 5_000, false], ['Blue', 12_500, true]]);
    expect((await s.send('PUT', '/api/settings', { billDay: 3, timeZone: 'America/New_York', paydays: null })).statusCode).toBe(409);
    await s.ok('POST', '/api/pay', { id: '0'.repeat(32), key: state.session!.items![0]!.key, amountCents: 5_000, paidOn: today, payerId: state.me.id, confirmation: null, duesCovered: 1 });
    const blue = state.session!.items![1]!.key;
    const { nextDue } = state.cards[0]!;
    state = await s.ok('POST', '/api/pay', { id: '1'.repeat(32), key: blue, amountCents: 12_500, paidOn: today, payerId: state.me.id, confirmation: null, duesCovered: 1 });
    // Extra on an earlier payday does not stand in for the minimum.
    expect(state.cards[0]).toMatchObject({ balanceCents: 187_500, nextDue });
    state = await s.ok('POST', '/api/session/undo', { key: blue });
    // The extra card payment is optional, so it does not hold up finishing.
    state = await s.ok('POST', '/api/session/finish', { skipRest: false });
    expect(state).toMatchObject({ completedMonths: [today], nextSession: addDays(today, 14), heldCents: 42_500 });
    const report = (await s.send('GET', `/api/reports/${today}`)).json();
    expect(report.summary).toMatchObject({ heldCents: 42_500 });
    expect(report.payments).toHaveLength(1);
    // The next payday can be done early, and asks for the rent and the card's minimum.
    state = await run(state, 105_000);
    expect(state.session!.items!.map((i) => i.label)).toEqual(['Rent', 'Blue']);
    await s.ok('POST', '/api/session/finish', { skipRest: true });
    const months = (await s.send('GET', '/api/months')).json() as Array<{ month: string }>;
    expect(months.map((m) => m.month)).toEqual([...new Set([monthOf(today), monthOf(addDays(today, 14))])]);
  });
  it('refuses a day that is not a payday, and paydays that make no sense', async () => {
    const state = await s.ok('GET', '/api/state');
    await set({ everyWeeks: 2, from: state.today });
    for (const month of [addDays(state.today, 1), monthOf(state.today)]) expect((await s.send('POST', '/api/session', { month, payerId: state.me.id })).statusCode).toBe(400);
    for (const paydays of [{ days: [10, 10] }, { days: [0, 15] }, { everyWeeks: 3, from: state.today }, { everyWeeks: 1, from: 'soon' }]) {
      expect((await s.send('PUT', '/api/settings', { billDay: 3, timeZone: 'America/New_York', paydays })).statusCode, JSON.stringify(paydays)).toBe(400);
    }
  });
  it('stays once a month unless told otherwise, and can go back', async () => {
    let state = await s.ok('GET', '/api/state');
    expect(state.settings).toMatchObject({ schedule: 1, paycheckCents: null });
    expect((await set({ days: [15, 1] })).settings.schedule).toEqual({ days: [15, 1] });
    state = await set(null);
    expect(state.settings.schedule).toBe(3);
    expect(state.nextSession).toMatch(/^\d{4}-\d{2}$/);
    expect([monthOf(state.today), addMonths(monthOf(state.today), 1)]).toContain(state.nextSession);
    expect(dateInMonth(state.nextSession, 3)).toHaveLength(10);
  });
});
