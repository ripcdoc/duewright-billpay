import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addMonths, dateInMonth, monthOf, todayIn } from '../src/money/index.ts';
import type { AppState, BillInput } from '../src/server/store.ts';
import { billInput, testServer } from './server.ts';

/** What happens to an agreed session when a bill, card or account is changed meanwhile. All figures are invented. */
let s: ReturnType<typeof testServer>;
let me: string;
const today = todayIn(new Date(), 'America/New_York');
const month = monthOf(today);
const day = Number(today.slice(8));
const later = (months: number) => dateInMonth(addMonths(month, months), day);
let count = 0;
const paymentId = () => (++count).toString(16).padStart(32, '0');
const bill = (state: AppState, name = 'Power') => state.bills.find((b) => b.name === name)!;
const item = (state: AppState, label: string) => state.session!.items!.find((i) => i.label === label)!;
const input = (over: Partial<BillInput> = {}) => billInput({ name: 'Power', expectedCents: 8_000, nextDue: today, dueDay: day, ...over });
const edit = (over: Partial<BillInput>, name = 'Power') => get().then((st) => s.ok('PUT', `/api/bills/${bill(st, name).id}`, input({ name, ...over })));
const card = (over: object = {}) => ({ name: 'Blue', lastFour: null, website: null, phone: null, balanceCents: 30_000, minimumCents: 2_500, aprBasisPoints: 1_999, dueDay: null, ...over });
const payment = (key: string, amountCents: number, over: object = {}) => ({ id: paymentId(), key, amountCents, paidOn: today, payerId: me, confirmation: null, duesCovered: 1, ...over });
const get = () => s.ok('GET', '/api/state');
const pay = (st: AppState, label: string, cents: number, over: object = {}) => s.ok('POST', '/api/pay', payment(item(st, label).key, cents, over));
const skip = (st: AppState, label: string) => s.ok('POST', '/api/session/skip', { key: item(st, label).key, reason: 'Waiting for a call' });

/** $600.00 in checking, $80.00 of power due today, a card with a $25.00 minimum, and $200.00 to live on. That leaves $295.00 extra for the card. */
let agreed: AppState;
beforeEach(async () => {
  s = testServer();
  me = (await s.setup()).json().me.id;
  await s.ok('PUT', '/api/settings', { billDay: day, timeZone: 'America/New_York' });
  await s.ok('POST', '/api/bills', input());
  await s.ok('POST', '/api/cards', card());
  await s.ok('PUT', '/api/plans/normal', { name: 'Normal', settings: { livingCents: 20_000, holidayCents: 0, unexpectedCents: 0, emergencyCents: 0, extraCard: { mode: 'rest' } } });
  await s.ok('POST', '/api/session', { month, payerId: me });
  await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents: 60_000 });
  agreed = await s.ok('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: false });
  expect(item(agreed, 'Blue').suggestedCents).toBe(30_000);
});
afterEach(() => s.close());

describe('a bill changed after the plan is agreed', () => {
  it('shows what it costs now, and keeps that before extra goes to a card', async () => {
    let state = await edit({ expectedCents: 30_000 });
    expect(item(state, 'Power')).toMatchObject({ status: 'pending', plannedCents: 8_000, suggestedCents: 30_000 });
    // 600 - 300 - 200 leaves 100 for the card.
    expect(item(state, 'Blue').suggestedCents).toBe(10_000);
    state = await skip(state, 'Power');
    expect(item(state, 'Blue').suggestedCents).toBe(10_000);
    expect((await s.ok('POST', '/api/session/undo', { key: item(state, 'Power').key })).session!.leftCents).toBe(agreed.session!.leftCents);
  });
  it('gives the same card amount once it is paid', async () => {
    const state = await pay(await edit({ expectedCents: 30_000 }), 'Power', 30_000);
    expect(item(state, 'Blue').suggestedCents).toBe(10_000);
    expect(state.session!.heldBackCents).toBe(0);
  });
  it('keeps the planned money when it costs less, until it is paid', async () => {
    const state = await edit({ expectedCents: 5_000 });
    expect(item(state, 'Power').suggestedCents).toBe(5_000);
    expect(state.session!.leftCents).toBe(agreed.session!.leftCents);
    expect((await pay(state, 'Power', 5_000)).session!.leftCents).toBe(agreed.session!.leftCents + 3_000);
  });
  it('shows a corrected date that is still in this session', async () => {
    const tomorrowish = await edit({ nextDue: dateInMonth(month, Math.max(1, day - 1)), dueDay: Math.max(1, day - 1) });
    expect(item(tomorrowish, 'Power').dues).toContain(bill(tomorrowish).nextDue);
  });
  it('drops off the list when its date moves past this session, and the next month stays owed', async () => {
    const state = await edit({ nextDue: later(1) });
    expect(item(state, 'Power').status).toBe('notDue');
    expect(state.session!.leftCents).toBe(agreed.session!.leftCents + 8_000);
    await pay(state, 'Blue', 10_000);
    const done = await s.ok('POST', '/api/session/finish', { skipRest: false });
    expect(bill(done).nextDue).toBe(later(1));
    const { summary } = (await s.send('GET', `/api/reports/${month}`)).json();
    expect(summary.items.map((i: { label: string }) => i.label)).toEqual(['Blue']);
  });
  it('never moves the date twice when a screen still shows the old one', async () => {
    const old = item(agreed, 'Power');
    await s.ok('POST', `/api/bills/${bill(agreed).id}/already-paid`, { upTo: today });
    const res = await s.send('POST', '/api/pay', payment(old.key, 8_000, { due: old.dues[0] }));
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/due date of "Power" has changed/);
    expect(bill(await get()).nextDue).toBe(later(1));
    // Paying the next one early is still possible, from a screen that shows its date.
    expect(bill(await s.ok('POST', '/api/pay', payment(old.key, 8_000, { due: later(1) }))).nextDue).toBe(later(2));
  });
  it('keeps a corrected date after "Take this back", and does not ask for the bill again', async () => {
    const paid = await pay(agreed, 'Power', 8_000);
    await edit({ nextDue: later(2) });
    const state = await s.ok('POST', '/api/session/undo', { key: item(paid, 'Power').key });
    expect([item(state, 'Power').status, bill(state).nextDue]).toEqual(['notDue', later(2)]);
  });
  it('is owed again when its date is put back into this session after paying', async () => {
    const state = await pay(agreed, 'Power', 8_000).then(() => edit({ nextDue: today }));
    expect(item(state, 'Power').status).toBe('part');
    expect(item(state, 'Blue').suggestedCents).toBe(Math.min(30_000, 60_000 - 16_000 - 20_000));
    expect(item(await pay(state, 'Power', 8_000), 'Power')).toMatchObject({ status: 'paid', paidCents: 16_000 });
  });
});

it('a bill added after the plan is agreed comes before extra for a card, until it is paid', async () => {
  let state = await s.ok('POST', '/api/bills', input({ name: 'Water', expectedCents: 25_000 }));
  const { id } = bill(state, 'Water');
  expect(state.session!.added).toEqual([{ billId: id, label: 'Water', due: today, cents: 25_000 }]);
  // 600 - 80 - 250 - 200 leaves 70 for the card.
  expect(item(state, 'Blue').suggestedCents).toBe(7_000);
  state = await s.ok('POST', '/api/pay', payment(`bill:${id}`, 25_000, { due: today }));
  expect(state.session!.added).toEqual([]);
  expect(item(state, 'Blue').suggestedCents).toBe(7_000);
});
it('a bill added for a later session changes nothing', async () => {
  const state = await s.ok('POST', '/api/bills', input({ name: 'Water', expectedCents: 25_000, nextDue: later(2) }));
  expect(state.session).toEqual(agreed.session);
});

describe('a card changed after the plan is agreed', () => {
  const change = (over: object) => s.ok('PUT', `/api/cards/${agreed.cards[0]!.id}`, card(over));
  it('never suggests more than is owed, and drops a card that owes nothing', async () => {
    expect(item(await change({ balanceCents: 1_000 }), 'Blue').suggestedCents).toBe(1_000);
    expect(item(await change({ balanceCents: 0 }), 'Blue').status).toBe('notDue');
  });
  it('keeps back a higher minimum when the card is skipped', async () => {
    await s.ok('POST', '/api/cards', card({ name: 'Green', minimumCents: 0, aprBasisPoints: 100 }));
    const state = await skip(await change({ minimumCents: 9_000 }), 'Blue');
    expect(state.session!.heldBackCents).toBe(6_500);
  });
});

it('the account that pays the bills cannot change while a session is open', async () => {
  const account = (name: string, paysBills: boolean) => ({ name, type: 'checking', lastFour: null, ableFeatures: false, paysBills });
  const first = (await s.ok('POST', '/api/accounts', account('Everyday', true))).accounts.at(-1)!;
  const second = (await s.ok('POST', '/api/accounts', account('Other', false))).accounts.at(-1)!;
  const left = (await pay(await get(), 'Power', 8_000)).session!.leftCents;
  for (const res of [
    await s.send('POST', `/api/accounts/${second.id}/pays-bills`, {}), await s.send('PUT', `/api/accounts/${second.id}`, account('Other', true)),
    await s.send('POST', '/api/accounts', account('Third', true)), await s.send('PUT', `/api/accounts/${first.id}`, { ...account('Everyday', false), type: 'savings' }),
  ]) expect([res.statusCode, res.json().message]).toEqual([409, expect.stringContaining('open bill session')]);
  const state = await s.ok('PUT', `/api/accounts/${second.id}`, account('Renamed', false));
  expect([state.billsFrom, state.session!.leftCents, state.accounts.length]).toEqual([first.id, left, 2]);
});
