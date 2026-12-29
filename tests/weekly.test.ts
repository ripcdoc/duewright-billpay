import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSheet } from '../src/import/sheet.ts';
import {
  activeDue, addDays, addMonths, allocate, contributionsFor, dateInMonth, daysBetween, dueAfter, duesInSession, monthOf, payingSession, projectTo, recordBillPayment, resumePaying, sessionAfter, stillOwed, sum,
  timesPerYear, todayIn,
} from '../src/money/index.ts';
import type { Bill, PaySchedule } from '../src/money/index.ts';
import type { AppState, BillInput } from '../src/server/store.ts';
import { bill, home, input, plan } from './helpers.ts';
import { billInput, testServer } from './server.ts';

/** Friday, January 4, 2030. */
const gas = (over: Partial<Bill> = {}) => bill({ id: 'gas', name: 'Gas', everyMonths: null, everyWeeks: 1, nextDue: '2030-01-04', dueDay: 4, expectedCents: 5_000, ...over });
const need = (b: Bill, session: string, schedule: PaySchedule = 1) =>
  sum(allocate(input({ session, schedule, bills: [b], plan: plan({ livingCents: 0, unexpectedCents: 0, emergencyCents: 0 }) })).lines.filter((l) => l.kind === 'bill').map((l) => l.neededCents));

describe('bills every week or every two weeks', () => {
  it('counts dates in weeks, across months, years and a leap day', () => {
    expect(dueAfter(gas(), '2028-02-26')).toBe('2028-03-04');
    expect(dueAfter(gas({ everyWeeks: 2 }), '2029-12-28')).toBe('2030-01-11');
    // The day of the month a weekly bill began on means nothing.
    expect(dueAfter(gas({ dueDay: 31 }), '2030-01-31')).toBe('2030-02-07');
    expect([timesPerYear(gas()), timesPerYear(gas({ everyWeeks: 2 })), timesPerYear(bill()), timesPerYear(bill({ everyMonths: 12 }))]).toEqual([52, 26, 12, 1]);
  });
  it('keeps money for every date before the next session: four in some months, five in others', () => {
    expect(duesInSession(gas(), '2030-01', 1)).toEqual(['2030-01-04', '2030-01-11', '2030-01-18', '2030-01-25']);
    expect(need(gas(), '2030-01')).toBe(20_000);
    expect(need(gas({ nextDue: '2030-03-01' }), '2030-03')).toBe(25_000);
    expect(need(gas({ everyWeeks: 2 }), '2030-01')).toBe(10_000);
    // Bill day the 15th: the session covers January 15 to February 14.
    expect(duesInSession(gas({ nextDue: '2030-01-18' }), '2030-01', 15)).toEqual(['2030-01-18', '2030-01-25', '2030-02-01', '2030-02-08']);
  });
  it('gives every date to exactly one session, whatever the paydays are', () => {
    const schedules: PaySchedule[] = [1, 15, 31, { days: [1, 15] }, { days: [15, 31] }, { everyWeeks: 1, from: '2030-01-04' }, { everyWeeks: 2, from: '2030-01-02' }];
    for (const schedule of schedules) for (const everyWeeks of [1, 2] as const) {
      let b = gas({ everyWeeks });
      let session = payingSession(b.nextDue!, schedule);
      const seen: string[] = [];
      while (seen.length < 60) {
        const dues = duesInSession(b, session, schedule);
        seen.push(...dues);
        b = projectTo([b], [], session, sessionAfter(session, schedule), schedule).bills[0]!;
        session = sessionAfter(session, schedule);
      }
      expect(seen).toEqual(seen.map((_, i) => addDays('2030-01-04', i * 7 * everyWeeks)));
    }
  });
  it('holds back for later paydays when a paycheck cannot cover them', () => {
    // Paid every two weeks, with $150 of daycare each week and $200 a paycheck: $100 short every time.
    const result = allocate(input({
      session: '2030-01-04', schedule: { everyWeeks: 2, from: '2030-01-04' }, paycheckCents: 20_000, checkingCents: 100_000,
      bills: [gas({ expectedCents: 15_000 })], plan: plan({ livingCents: 0, unexpectedCents: 0, emergencyCents: 0 }),
    }));
    expect(result.lines.find((l) => l.refId === 'gas')).toMatchObject({ neededCents: 30_000, dates: 2 });
    expect(result.byStep.nextPayday).toBe(20_000);
  });
  it('says exactly how much is missing', () => {
    expect(allocate(input({ schedule: 1, checkingCents: 12_000, bills: [gas()] })).shortfallCents).toBe(8_000);
  });
  it('pays one date and leaves the others owed', () => {
    const pay = (h: ReturnType<typeof home>, over: object = {}) => recordBillPayment(h, { paymentId: 'p', billId: 'gas', sessionId: null, amountCents: 5_000, paidOn: '2030-01-04', paidBy: 'Alex', ...over }).household;
    const one = pay(home({ bills: [gas()] }));
    expect(activeDue(one.bills[0]!)).toBe('2030-01-11');
    expect(stillOwed(one.bills, [], '2030-01', 1)).toBe(15_000);
    expect(activeDue(pay(one, { duesCovered: 2 }).bills[0]!)).toBe('2030-01-25');
    const part = pay(one, { amountCents: 2_000, restOwed: true });
    expect(part.bills[0]).toMatchObject({ nextDue: '2030-01-11', partPaidCents: 2_000 });
    expect(stillOwed(part.bills, [], '2030-01', 1)).toBe(13_000);
  });
  it('owes nothing for weeks inside a pause, and stops on its last day', () => {
    const notPaying = { mode: 'paused', until: '2030-01-20', decidedBy: 'Alex', decidedOn: '2030-01-01' } as const;
    expect(duesInSession(gas({ notPaying }), '2030-01', 1)).toEqual(['2030-01-25']);
    expect(resumePaying(gas({ notPaying }), '2030-01-12').nextDue).toBe('2030-01-18');
    expect(duesInSession(gas({ endDate: '2030-01-17' }), '2030-01', 1)).toEqual(['2030-01-04', '2030-01-11']);
  });
  it('is never saved ahead for', () => {
    expect(contributionsFor([gas({ nextDue: '2030-06-07' })], [], '2030-01', 1)).toEqual([]);
  });
  it('reads them from a spreadsheet', () => {
    const often = (text: string) => readSheet(`Name,Amount,Due,How often,Save ahead\nGas,50,2030-01-04,${text},yes`)[0]!.bill;
    for (const text of ['weekly', 'Every week']) expect(often(text)).toMatchObject({ everyMonths: null, everyWeeks: 1, saveAhead: false });
    for (const text of ['every two weeks', 'Every 2 weeks', 'biweekly', 'every other week']) expect(often(text)).toMatchObject({ everyMonths: null, everyWeeks: 2 });
    expect(often('monthly')).toMatchObject({ everyMonths: 1, everyWeeks: null });
    expect(often('every 3 weeks')).toBeNull();
  });
});

describe('a weekly bill in a session', () => {
  let s: ReturnType<typeof testServer>;
  let me: string;
  let dates: string[];
  let count = 0;
  const today = todayIn(new Date(), 'America/New_York');
  const month = monthOf(today);
  const billDay = Number(today.slice(8));
  const amounts = { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: false };
  const item = (state: AppState, label: string) => state.session!.items!.find((i) => i.label === label)!;
  const record = (state: AppState, label: string, amountCents: number, over: object = {}) => s.ok('POST', '/api/pay',
    { id: (++count).toString(16).padStart(32, '0'), key: item(state, label).key, amountCents, paidOn: today, payerId: me, confirmation: null, duesCovered: 1, ...over });
  const weekly = (over: Partial<BillInput> = {}) => billInput({ name: 'Gas', priority: 'required', everyMonths: null, everyWeeks: 1, nextDue: today, dueDay: billDay, expectedCents: 5_000, leadDays: [1], ...over });

  beforeEach(async () => {
    s = testServer();
    me = (await s.setup()).json().me.id;
    await s.ok('PUT', '/api/settings', { billDay, timeZone: 'America/New_York' });
    await s.ok('POST', '/api/cards', { name: 'Blue', lastFour: null, website: null, phone: null, balanceCents: 500_000, minimumCents: 2_500, aprBasisPoints: 1_999, dueDay: null });
    await s.ok('PUT', '/api/plans/normal', { name: 'Normal', settings: { livingCents: 20_000, holidayCents: 0, unexpectedCents: 0, emergencyCents: 0, extraCard: { mode: 'rest' } } });
    dates = [];
    for (let d = today; d < dateInMonth(addMonths(month, 1), billDay); d = addDays(d, 7)) dates.push(d);
  });
  afterEach(() => s.close());
  async function begin(checkingCents: number, over: object = {}) {
    await s.ok('POST', '/api/session', { month, payerId: me });
    await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents });
    return s.ok('POST', '/api/session/plan', { ...amounts, ...over });
  }

  it('never offers the money of later weeks to a card, and follows the real amounts', async () => {
    await s.ok('POST', '/api/bills', weekly());
    let state = await begin(100_000);
    const all = dates.length * 5_000;
    expect(item(state, 'Gas')).toMatchObject({ plannedCents: all, reservedCents: all, dues: dates });
    const forCard = 100_000 - 20_000 - all;
    expect(item(state, 'Blue').suggestedCents).toBe(forCard);
    state = await record(state, 'Gas', 6_000);
    expect(item(state, 'Gas')).toMatchObject({ status: 'part', paidCents: 6_000, openCents: all - 5_000 });
    // $10 more than expected, so $10 less for the card. The other weeks stay whole.
    expect(item(state, 'Blue').suggestedCents).toBe(forCard - 1_000);
    state = await record(state, 'Gas', 3_500);
    expect(item(state, 'Blue').suggestedCents).toBe(forCard + 500);
    // The rest at once closes it.
    state = await record(state, 'Gas', all - 10_000, { duesCovered: dates.length - 2 });
    expect(item(state, 'Gas')).toMatchObject({ status: 'paid', paidCents: all - 500 });
    expect(state.bills[0]!.nextDue).toBe(addDays(today, dates.length * 7));
    expect(item(state, 'Blue').suggestedCents).toBe(forCard + 500);
    state = await s.ok('POST', '/api/session/undo', { key: item(state, 'Gas').key });
    expect(item(state, 'Gas')).toMatchObject({ status: 'pending', paidCents: 0 });
    expect(state.bills[0]!.nextDue).toBe(today);
    expect(item(state, 'Blue').suggestedCents).toBe(forCard);
  });
  it('keeps extra from cards while later weeks are not covered', async () => {
    await s.ok('POST', '/api/bills', weekly({ priority: 'flexible' }));
    const all = dates.length * 5_000;
    // Enough for the card minimum and all but $30 of the gas.
    let state = await begin(2_500 + all - 3_000, { acceptShort: true });
    expect(item(state, 'Gas').shortCents).toBe(3_000);
    state = await record(state, 'Gas', 4_000);
    expect(state.session).toMatchObject({ leftCents: 1_000, heldBackCents: 3_000 });
    expect(item(state, 'Blue').suggestedCents).toBe(2_500);
  });
  it('keeps the money when it is left for later, and the next payments count between sessions', async () => {
    const id = (await s.ok('POST', '/api/bills', weekly())).bills[0]!.id;
    let state = await begin(100_000);
    const { suggestedCents } = item(state, 'Blue');
    state = await s.ok('POST', '/api/session/skip', { key: `bill:${id}`, reason: 'Kept in checking until each date' });
    expect(item(state, 'Blue').suggestedCents).toBe(suggestedCents);
    await record(state, 'Blue', suggestedCents);
    state = await s.ok('POST', '/api/session/finish', { skipRest: false });
    const report = (await s.send('GET', `/api/reports/${month}`)).json();
    expect(report.summary.items.find((i: { label: string }) => i.label === 'Gas')).toMatchObject({ status: 'skipped', weekly: true });
    expect(stillOwed(state.bills, state.funds, month, billDay)).toBe(dates.length * 5_000);
    state = await s.ok('POST', '/api/pay', { id: 'f'.repeat(32), key: `bill:${id}`, amountCents: 4_800, paidOn: today, payerId: me, confirmation: null, duesCovered: 1 });
    expect(state.bills[0]!.nextDue).toBe(addDays(today, 7));
    expect(stillOwed(state.bills, state.funds, month, billDay)).toBe((dates.length - 1) * 5_000);
  });
  it('keeps the money for the other missed dates of a monthly bill too', async () => {
    const last = dateInMonth(addMonths(month, -1), billDay);
    await s.ok('POST', '/api/bills', billInput({ name: 'Water', nextDue: last, dueDay: billDay, expectedCents: 5_000 }));
    let state = await begin(100_000);
    expect(item(state, 'Water').dues).toHaveLength(2);
    const { suggestedCents } = item(state, 'Blue');
    state = await record(state, 'Water', 5_000);
    expect(item(state, 'Water')).toMatchObject({ status: 'part', paidCents: 5_000 });
    expect(item(state, 'Blue').suggestedCents).toBe(suggestedCents);
    state = await record(state, 'Water', 5_000);
    expect(item(state, 'Water').status).toBe('paid');
    expect(item(state, 'Blue').suggestedCents).toBe(suggestedCents);
  });
  it('frees the money of later weeks when it is no longer being paid', async () => {
    const id = (await s.ok('POST', '/api/bills', weekly())).bills[0]!.id;
    let state = await begin(100_000);
    await record(state, 'Gas', 5_000);
    state = await s.ok('POST', '/api/not-paying', { billIds: [id], cardIds: [], choice: { mode: 'none' } });
    expect(item(state, 'Blue').suggestedCents).toBe(100_000 - 20_000 - 5_000);
  });
  it('checks what is saved, and never turns one into a one-time bill by accident', async () => {
    const { bills } = await s.ok('POST', '/api/bills', weekly());
    expect(bills[0]).toMatchObject({ everyMonths: null, everyWeeks: 1 });
    for (const over of [{ everyMonths: 1 }, { nextDue: null }, { everyWeeks: 3 }, { saveAhead: true, heldIn: 'x' }]) expect((await s.send('POST', '/api/bills', weekly(over as Partial<BillInput>))).statusCode).toBe(400);
    const { everyWeeks: _, ...old } = weekly();
    expect((await s.send('PUT', `/api/bills/${bills[0]!.id}`, old)).json().message).toMatch(/Reload/);
    expect((await s.ok('PUT', `/api/bills/${bills[0]!.id}`, weekly({ everyMonths: 1, everyWeeks: null }))).bills[0]).toMatchObject({ everyMonths: 1, everyWeeks: null });
  });
  it('finds a price increase per week, also when one payment covered several, and ignores ups and downs', async () => {
    const start = addDays(today, -70);
    const id = (await s.ok('POST', '/api/bills', weekly({ name: 'Daycare', nextDue: start, dueDay: Number(start.slice(8)) }))).bills[0]!.id;
    const payAt = (n: number, amountCents: number, duesCovered = 1) =>
      s.ok('POST', '/api/pay', { id: (++count).toString(16).padStart(32, 'e'), key: `bill:${id}`, amountCents, paidOn: addDays(start, n * 7), payerId: me, confirmation: null, duesCovered });
    for (const n of [0, 1]) await payAt(n, 5_000);
    let state = await payAt(2, 15_000, 3);
    expect(state.prices).toEqual([{ billId: id, rise: null, recentCents: 5_000 }]);
    state = await payAt(5, 6_000);
    expect(state.prices[0]!.rise).toMatchObject({ fromCents: 5_000, toCents: 6_000, kind: 'jump' });
    state = await payAt(6, 6_100);
    state = await payAt(7, 6_200);
    expect(state.prices[0]!.rise).toBeNull();
  });
  it('notices a weekly price that doubles after two payments in a row, not when one payment covers two weeks', async () => {
    const start = addDays(today, -70);
    const id = (await s.ok('POST', '/api/bills', weekly({ name: 'Daycare', nextDue: start, dueDay: Number(start.slice(8)) }))).bills[0]!.id;
    const payAt = async (n: number, amountCents: number, duesCovered = 1) =>
      (await s.ok('POST', '/api/pay', { id: (++count).toString(16).padStart(32, 'd'), key: `bill:${id}`, amountCents, paidOn: addDays(start, n * 7), payerId: me, confirmation: null, duesCovered })).prices[0]?.rise ?? null;
    for (const n of [0, 1, 2]) await payAt(n, 5_000);
    expect(await payAt(3, 10_000, 2)).toBeNull();
    expect(await payAt(5, 10_000)).toBeNull();
    expect(await payAt(6, 10_000)).toMatchObject({ fromCents: 5_000, toCents: 10_000, kind: 'jump' });
  });
  it('puts every week in the calendar, and reminds about the next one only', async () => {
    const state = await s.ok('POST', '/api/bills', weekly());
    expect(state.reminders.filter((r) => r.label === 'Gas')).toHaveLength(1);
    const days = [...(await s.send('GET', '/api/calendar.ics')).body.matchAll(/VALUE=DATE:(\d{8})\r\nDTEND.*\r\nSUMMARY:Gas due/g)].map((m) => m[1]!);
    expect(days.length).toBeGreaterThan(50);
    const iso = days.map((d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`);
    expect(iso.every((d, i) => i === 0 || daysBetween(iso[i - 1]!, d) === 7)).toBe(true);
  });
});

it('leaves the plan of a monthly bill as it was', () => {
  const line = allocate(input({ bills: [bill()] })).lines[0]!;
  expect(line).not.toHaveProperty('dates');
});
