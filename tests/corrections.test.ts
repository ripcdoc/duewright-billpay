import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, addMonths, monthOf, todayIn } from '../src/money/index.ts';
import type { AppState, BillInput } from '../src/server/store.ts';
import { billInput, testServer } from './server.ts';

/** Problems found in the 0.15 code review. All figures are invented. */
let s: ReturnType<typeof testServer>;
let me: string;
let state: AppState;
const today = todayIn(new Date(), 'America/New_York');
const month = monthOf(today);
const day = Number(today.slice(8));
let count = 0;
const payment = (key: string, amountCents: number, over: object = {}) =>
  ({ id: (++count).toString(16).padStart(32, '0'), key, amountCents, paidOn: today, payerId: me, confirmation: null, duesCovered: 1, ...over });
const oneOff = (source: string, amountCents: number) => {
  const { key: _, duesCovered: __, ...rest } = payment('', amountCents);
  return { ...rest, label: 'Tow truck', source };
};
const pay = async (key: string, cents: number, over: object = {}) => (state = await s.ok('POST', '/api/pay', payment(key, cents, over)));
const account = (name: string) => state.accounts.find((a) => a.name === name)!;
const bill = (name: string) => state.bills.find((b) => b.name === name)!;
const card = (name: string) => state.cards.find((c) => c.name === name)!;
const fund = (label: string) => state.funds.find((f) => f.label === label)!;
const item = (label: string) => state.session!.items!.find((i) => i.label === label)!;
const labelled = (name: string) => state.funds.filter((f) => f.accountId === account(name).id).reduce((n, f) => n + f.balanceCents, 0);
const paymentOf = (label: string) => (s.db.prepare('SELECT id FROM payments WHERE label = ? ORDER BY rowid DESC').get(label) as { id: string }).id;

const addAccount = async (name: string, type: string) => (state = await s.ok('POST', '/api/accounts', { name, type, lastFour: null, ableFeatures: false }));
const addBill = async (over: Partial<BillInput>) => (state = await s.ok('POST', '/api/bills', billInput({ nextDue: today, dueDay: day, amountIsEstimate: false, ...over })));
const cardInput = (over: object = {}) => ({ name: 'Red', lastFour: null, website: null, phone: null, balanceCents: 50_000, minimumCents: 10_000, aprBasisPoints: 1_000, dueDay: null, limitCents: null, ...over });
const addCard = async (over: object = {}) => (state = await s.ok('POST', '/api/cards', cardInput(over)));
const saveAheadBill = () => addBill({ name: 'Tax', priority: 'required', everyMonths: 12, expectedCents: 60_000, saveAhead: true, heldIn: account('Savings').id, ...later(7) });
const later = (months: number) => ({ nextDue: `${addMonths(month, months)}-10`, dueDay: 10 });
const fill = async (name: string, cents: number, label: string) =>
  (state = await s.ok('PUT', `/api/accounts/${account(name).id}/balance`, { realCents: account(name).balanceCents + cents, changes: { [fund(label).id]: cents } }));
const open = async (checkingCents: number, settings: object = {}, key = month) => {
  await s.ok('POST', '/api/session', { month: key, payerId: me });
  await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents });
  return agree(settings);
};
const agree = async (overrides: object = {}) => (state = await s.ok('POST', '/api/session/plan', { planId: 'normal', overrides, saveAhead: {}, acceptShort: true }));

beforeEach(async () => {
  s = testServer();
  me = (await s.setup()).json().me.id;
  await s.ok('PUT', '/api/settings', { billDay: day, timeZone: 'America/New_York' });
  await addAccount('Savings', 'savings');
  await addAccount('Vault', 'vault');
  state = await s.ok('POST', '/api/funds', { kind: 'emergency', label: 'Emergency', accountId: account('Vault').id, targetCents: null });
});
afterEach(() => s.close());

describe('savings that change account', () => {
  beforeEach(async () => { await saveAheadBill(); await fill('Savings', 30_000, 'Tax'); });
  const heldInVault = (over: object = {}) => ({ ...billInput({ name: 'Tax', priority: 'required', everyMonths: 12, expectedCents: 60_000, amountIsEstimate: false, saveAhead: true, heldIn: account('Vault').id, ...later(7) }), ...over });

  it('asks whether the money was moved before a bill is held somewhere else', async () => {
    const url = `/api/bills/${bill('Tax').id}`;
    expect((await s.send('PUT', url, heldInVault())).json().message).toContain('$300.00');
    state = await s.ok('PUT', url, heldInVault({ savingsMove: 'moved' }));
    expect([account('Savings').balanceCents, account('Vault').balanceCents, labelled('Savings'), labelled('Vault')]).toEqual([0, 30_000, 0, 30_000]);
  });
  it('changes only the label when the money was there all along', async () => {
    await s.ok('PUT', `/api/accounts/${account('Vault').id}/balance`, { realCents: 30_000, changes: { [fund('Emergency').id]: 30_000 } });
    state = await s.ok('PUT', `/api/bills/${bill('Tax').id}`, heldInVault({ savingsMove: 'already' }));
    expect([account('Savings').balanceCents, account('Vault').balanceCents, labelled('Vault')]).toEqual([30_000, 30_000, 60_000]);
  });
  it('asks the same for emergency money', async () => {
    await fill('Vault', 20_000, 'Emergency');
    const input = { label: 'Emergency', accountId: account('Savings').id, targetCents: null };
    expect((await s.send('PUT', `/api/funds/${fund('Emergency').id}`, input)).statusCode).toBe(400);
    state = await s.ok('PUT', `/api/funds/${fund('Emergency').id}`, { ...input, savingsMove: 'moved' });
    expect([account('Savings').balanceCents, account('Vault').balanceCents]).toEqual([50_000, 0]);
  });
  it('asks the same when a bill is retired', async () => {
    const url = `/api/bills/${bill('Tax').id}/retire`;
    const input = { endDate: today, moveSavingsTo: fund('Emergency').id };
    expect((await s.send('POST', url, input)).statusCode).toBe(400);
    expect(bill('Tax').endDate).toBeNull();
    state = await s.ok('POST', url, { ...input, savingsMove: 'moved' });
    expect([account('Savings').balanceCents, account('Vault').balanceCents, labelled('Vault')]).toEqual([0, 30_000, 30_000]);
  });
  it('waits until an agreed session is finished, because its transfers are already worked out', async () => {
    await open(100_000);
    expect((await s.send('PUT', `/api/bills/${bill('Tax').id}`, heldInVault({ savingsMove: 'moved' }))).statusCode).toBe(409);
  });
  it('asks nothing when no money is held', async () => {
    await s.ok('PUT', `/api/accounts/${account('Savings').id}/balance`, { realCents: 0, changes: { [fund('Tax').id]: -30_000 } });
    await s.ok('PUT', `/api/bills/${bill('Tax').id}`, heldInVault());
  });
});

describe('a card paid less than its minimum', () => {
  beforeEach(async () => { await addCard(); await addCard({ name: 'Blue', balanceCents: 90_000, minimumCents: 2_000, aprBasisPoints: 500 }); });
  const red = () => `card:${card('Red').id}`;

  it('keeps the rest back instead of offering it to another card', async () => {
    await open(22_000, { livingCents: 10_000 });
    expect(item('Blue').suggestedCents).toBe(2_000);
    await pay(red(), 4_000, { restOwed: true });
    expect(item('Red')).toMatchObject({ status: 'part', paidCents: 4_000 });
    expect(card('Red').partPaidCents).toBe(4_000);
    expect(item('Blue').suggestedCents).toBe(2_000);
    await pay(red(), 6_000);
    expect(item('Red')).toMatchObject({ status: 'paid', paidCents: 10_000 });
    expect(card('Red').partPaidCents).toBe(0);
    expect(state.session!.leftCents).toBe(0);
  });
  it('frees the rest when nothing more is owed', async () => {
    await open(22_000, { livingCents: 10_000 });
    await pay(red(), 4_000, { restOwed: false });
    expect(item('Red').status).toBe('paid');
    expect(item('Blue').suggestedCents).toBe(8_000);
  });
  it('keeps the due date until the whole minimum is paid, in as many parts as it takes', async () => {
    await addCard({ name: 'Green', dueDay: day });
    const green = `card:${card('Green').id}`;
    const due = card('Green').nextDue;
    await pay(green, 4_000, { restOwed: true });
    expect(card('Green')).toMatchObject({ nextDue: due, partPaidCents: 4_000 });
    await pay(green, 1_000, { restOwed: true });
    expect(card('Green')).toMatchObject({ nextDue: due, partPaidCents: 5_000 });
    await pay(green, 5_000);
    expect(card('Green').nextDue! > due!).toBe(true);
    expect(card('Green').partPaidCents).toBe(0);
  });
  it('asks only for the rest in the next session, and starts again when a new minimum is entered', async () => {
    await open(50_000);
    await pay(red(), 4_000, { restOwed: true });
    state = await s.ok('POST', '/api/session/finish', { skipRest: true });
    await s.ok('POST', '/api/session', { month: addMonths(month, 1), payerId: me });
    await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents: 50_000 });
    await agree();
    expect(item('Red').plannedCents).toBe(6_000);
    await s.ok('PUT', '/api/session/step', { step: 'plan', card: { id: card('Red').id, balanceCents: 46_000, minimumCents: 12_000 } });
    await agree();
    expect(item('Red').plannedCents).toBe(12_000);
  });
  it('takes every part back', async () => {
    await open(50_000);
    const before = state;
    await pay(red(), 4_000, { restOwed: true });
    await pay(red(), 1_000, { restOwed: true });
    state = await s.ok('POST', '/api/session/undo', { key: red() });
    expect(state.cards).toEqual(before.cards);
    expect(state.session).toEqual(before.session);
  });
});

describe('money during a session', () => {
  it('takes something paid from living money out of living money only', async () => {
    await addCard();
    await open(100_000, { livingCents: 40_000 });
    const before = state.session!;
    state = await s.ok('POST', '/api/one-offs', oneOff('living', 10_000));
    expect(state.session!.livingCents).toBe(30_000);
    expect(state.session!.leftCents).toBe(before.leftCents);
    expect(item('Red').suggestedCents).toBe(before.items![0]!.suggestedCents);
    // More than there is comes out of the rest.
    state = await s.ok('POST', '/api/one-offs', oneOff('living', 35_000));
    expect(state.session).toMatchObject({ livingCents: 0, leftCents: before.leftCents - 5_000 });
  });
  it('remembers what living money was spent when the plan is changed', async () => {
    await open(100_000, { livingCents: 40_000 });
    const { leftCents } = state.session!;
    await s.ok('POST', '/api/one-offs', oneOff('living', 10_000));
    await agree({ livingCents: 40_000 });
    expect(state.session).toMatchObject({ livingCents: 30_000, leftCents, livingSpentCents: 10_000 });
  });
  it('keeps back set-aside money that has no savings item, and never offers it to a card', async () => {
    await addCard();
    await open(100_000, { holidayCents: 30_000, unexpectedCents: 5_000 });
    expect(state.session).toMatchObject({ leftCents: 55_000, transfers: [], noPlaceCents: 35_000 });
    expect(item('Red').suggestedCents).toBe(50_000);
    await pay(`card:${card('Red').id}`, 10_000);
    expect(state.session!.leftCents).toBe(55_000);
  });
  it('remembers emergency money when the checking balance is entered again', async () => {
    await fill('Vault', 50_000, 'Emergency');
    await s.ok('POST', '/api/session', { month, payerId: me });
    const checking = (over: object = {}) => s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents: 10_000, ...over });
    await checking();
    await s.ok('POST', '/api/session/emergency', { cents: 20_000 });
    expect((await checking()).session).toMatchObject({ addedCents: 20_000, emergencyCents: 20_000 });
    // Already in the balance the bank shows, so it must not count twice.
    expect((await checking({ checkingCents: 30_000, includesEmergency: true })).session).toMatchObject({ addedCents: 0, emergencyCents: 20_000 });
    expect((await s.send('POST', '/api/session/cancel')).statusCode).toBe(400);
    expect((await checking({ includesEmergency: false })).session!.addedCents).toBe(20_000);
  });
  it('drops the savings transfer for a bill that is retired meanwhile', async () => {
    await saveAheadBill();
    await addBill({ name: 'Water', everyMonths: 3, expectedCents: 12_000, saveAhead: true, heldIn: account('Savings').id, ...later(7) });
    await open(100_000);
    const line = (label: string) => state.session!.transfers[0]!.lines.find((l) => l.label === label)!.cents;
    const [tax, water, left] = [line('Tax'), line('Water'), state.session!.leftCents];
    state = await s.ok('POST', `/api/bills/${bill('Tax').id}/retire`, { endDate: today, moveSavingsTo: null });
    expect(state.session!.transfers).toMatchObject([{ totalCents: water, lines: [{ label: 'Water' }] }]);
    expect(state.session!.leftCents).toBe(left + tax);
    state = await s.ok('POST', '/api/session/transfer', { accountId: account('Savings').id, done: true });
    expect([fund('Tax').balanceCents, fund('Water').balanceCents]).toEqual([0, water]);
    // What was really moved stays moved.
    state = await s.ok('POST', `/api/bills/${bill('Water').id}/retire`, { endDate: today, moveSavingsTo: fund('Tax').id });
    expect(state.session!.transfers[0]!.totalCents).toBe(water);
  });
  it('does not wait for a transfer that has nothing left in it', async () => {
    await saveAheadBill();
    await open(100_000);
    state = await s.ok('POST', `/api/bills/${bill('Tax').id}/retire`, { endDate: today, moveSavingsTo: null });
    expect(state.session!.transfers).toEqual([]);
    await s.ok('POST', '/api/session/finish', { skipRest: false });
  });
  it('records an earlier month\'s transfer after a later one', async () => {
    for (const m of [addMonths(month, 1), month]) {
      await open(100_000, { emergencyCents: 5_000 }, m);
      state = await s.ok('POST', '/api/session/transfer', { accountId: account('Vault').id, done: true });
      await s.ok('POST', '/api/session/finish', { skipRest: true });
    }
    expect(fund('Emergency')).toMatchObject({ balanceCents: 10_000, contributedThrough: addMonths(month, 1) });
  });
});

describe('taking a payment back', () => {
  it('keeps a card balance and statement that were corrected since', async () => {
    await addCard({ balanceCents: 30_000 });
    await open(100_000);
    await pay(`card:${card('Red').id}`, 10_000);
    await s.ok('PUT', `/api/cards/${card('Red').id}`, cardInput({ balanceCents: 45_000, minimumCents: 11_000 }));
    state = await s.ok('POST', '/api/session/undo', { key: `card:${card('Red').id}` });
    expect(card('Red')).toMatchObject({ balanceCents: 55_000, minimumCents: 11_000 });
  });
  it('still works for a session that was open during the update', async () => {
    await addBill({ name: 'Power' });
    await addCard({ dueDay: day });
    await open(100_000);
    const before = state;
    await pay(`bill:${bill('Power').id}`, 5_000);
    await pay(`card:${card('Red').id}`, 10_000);
    // What 0.16 saved instead of noting it with the payment.
    s.db.prepare('UPDATE payments SET changed = NULL').run();
    const { progress } = s.db.prepare('SELECT progress FROM sessions').get() as { progress: string };
    s.db.prepare('UPDATE sessions SET progress = ?').run(JSON.stringify({ ...JSON.parse(progress), before: {
      [`bill:${bill('Power').id}`]: { nextDue: today, owedCents: null, contributedThrough: null, cardCents: null, partPaidCents: 0 },
      [`card:${card('Red').id}`]: { nextDue: today, owedCents: null, contributedThrough: null, cardCents: 50_000, statementCents: null },
    } }));
    for (const key of [`bill:${bill('Power').id}`, `card:${card('Red').id}`]) state = await s.ok('POST', '/api/session/undo', { key });
    for (const part of ['bills', 'cards', 'funds', 'session'] as const) expect(state[part], part).toEqual(before[part]);
  });
  it('keeps a due date that was corrected since', async () => {
    await addBill({ name: 'Power' });
    await open(100_000);
    const key = `bill:${bill('Power').id}`;
    await pay(key, 5_000);
    const corrected = `${addMonths(month, 2)}-20`;
    await s.ok('PUT', `/api/bills/${bill('Power').id}`, billInput({ name: 'Power', nextDue: corrected, dueDay: 20 }));
    state = await s.ok('POST', '/api/session/undo', { key });
    expect(bill('Power').nextDue).toBe(corrected);
    expect(state.unclearedCents).toBe(0);
  });
});

describe('correcting a recorded payment', () => {
  const remove = (label: string) => s.send('POST', `/api/payments/${paymentOf(label)}/remove`);
  const fix = (label: string, over: object) => s.send('PUT', `/api/payments/${paymentOf(label)}`, { amountCents: 0, paidOn: today, payerId: me, confirmation: null, ...over });

  it('removes one paid outside a session and puts the due date back', async () => {
    await addBill({ name: 'Power' });
    const before = state;
    await pay(`bill:${bill('Power').id}`, 5_000);
    expect((await remove('Power')).statusCode).toBe(200);
    state = await s.ok('GET', '/api/state');
    expect(state.bills).toEqual(before.bills);
    expect((await s.send('GET', '/api/payments')).json()).toEqual([]);
    expect((await s.send('GET', '/api/audit')).body).toContain('Removed the $50.00 payment');
  });
  it('puts savings, a debt and a card back by exactly what was paid', async () => {
    await saveAheadBill();
    await fill('Savings', 50_000, 'Tax');
    await addBill({ name: 'Old debt', everyMonths: null, nextDue: null, dueDay: 1, expectedCents: 0, balanceCents: 40_000 });
    await addCard();
    const before = state;
    await pay(`bill:${bill('Tax').id}`, 60_000);
    await pay(`bill:${bill('Old debt').id}`, 15_000);
    await pay(`card:${card('Red').id}`, 20_000);
    expect(account('Savings').balanceCents).toBe(0);
    for (const label of ['Tax', 'Old debt', 'Red']) expect((await remove(label)).statusCode, label).toBe(200);
    state = await s.ok('GET', '/api/state');
    for (const part of ['bills', 'cards', 'funds', 'accounts'] as const) expect(state[part], part).toEqual(before[part]);
  });
  it('removes something unexpected and returns the emergency money', async () => {
    await fill('Vault', 50_000, 'Emergency');
    await s.ok('POST', '/api/one-offs', oneOff('emergency', 8_000));
    await remove('Tow truck');
    state = await s.ok('GET', '/api/state');
    expect([fund('Emergency').balanceCents, account('Vault').balanceCents, state.emergencyUsedCents]).toEqual([50_000, 50_000, 0]);
  });
  it('leaves the due date alone when a later payment has moved it on', async () => {
    await addBill({ name: 'Power' });
    const key = `bill:${bill('Power').id}`;
    await pay(key, 5_000);
    const first = paymentOf('Power');
    await pay(key, 5_000);
    const { nextDue } = bill('Power');
    state = await s.ok('POST', `/api/payments/${first}/remove`);
    expect(bill('Power').nextDue).toBe(nextDue);
  });
  it('asks for the later part to go first', async () => {
    await addBill({ name: 'Rent', expectedCents: 90_000 });
    const key = `bill:${bill('Rent').id}`;
    await pay(key, 20_000, { restOwed: true });
    const first = paymentOf('Rent');
    await pay(key, 70_000);
    expect((await s.send('POST', `/api/payments/${first}/remove`)).statusCode).toBe(409);
    await remove('Rent');
    state = await s.ok('POST', `/api/payments/${first}/remove`);
    expect(bill('Rent')).toMatchObject({ nextDue: today, partPaidCents: 0 });
  });
  it('corrects an amount and moves balances by the difference only', async () => {
    await saveAheadBill();
    await fill('Savings', 60_000, 'Tax');
    await addCard();
    await pay(`bill:${bill('Tax').id}`, 50_000);
    await pay(`card:${card('Red').id}`, 20_000);
    const { nextDue } = bill('Tax');
    expect((await fix('Tax', { amountCents: 55_000, confirmation: 'B-2' })).statusCode).toBe(200);
    state = await s.ok('GET', '/api/state');
    expect([fund('Tax').balanceCents, account('Savings').balanceCents]).toEqual([5_000, 5_000]);
    // Savings run out, so the rest came from checking.
    await fix('Tax', { amountCents: 70_000 });
    state = await s.ok('GET', '/api/state');
    expect([fund('Tax').balanceCents, state.uncleared.find((u) => u.label === 'Tax')!.cents]).toEqual([0, 10_000]);
    await fix('Tax', { amountCents: 40_000 });
    await fix('Red', { amountCents: 2_000 });
    state = await s.ok('GET', '/api/state');
    expect([fund('Tax').balanceCents, bill('Tax').nextDue, card('Red').balanceCents]).toEqual([20_000, nextDue, 48_000]);
    await remove('Tax');
    await remove('Red');
    state = await s.ok('GET', '/api/state');
    expect([fund('Tax').balanceCents, card('Red').balanceCents]).toEqual([60_000, 50_000]);
  });
  it('corrects a part payment, but not up to the whole bill', async () => {
    await addBill({ name: 'Rent', expectedCents: 90_000 });
    await pay(`bill:${bill('Rent').id}`, 20_000, { restOwed: true });
    await fix('Rent', { amountCents: 30_000 });
    expect((await s.ok('GET', '/api/state')).bills[0]!.partPaidCents).toBe(30_000);
    expect((await fix('Rent', { amountCents: 90_000 })).statusCode).toBe(409);
  });
  it('waits until an open session is finished, then says so in its report', async () => {
    await addBill({ name: 'Power' });
    await open(100_000);
    await pay(`bill:${bill('Power').id}`, 5_000);
    expect((await remove('Power')).statusCode).toBe(409);
    expect((await fix('Power', { amountCents: 4_000 })).statusCode).toBe(409);
    await s.ok('POST', '/api/session/finish', { skipRest: true });
    await remove('Power');
    state = await s.ok('GET', '/api/state');
    expect(bill('Power').nextDue).toBe(today);
    const report = (await s.send('GET', `/api/reports/${month}`)).json();
    expect(report.payments).toEqual([]);
    expect(report.summary.items).toMatchObject([{ label: 'Power', status: 'skipped', reason: `The payment was removed on ${today}` }]);
  });
  it('handles payments recorded before this was added', async () => {
    await addBill({ name: 'Power' });
    await addCard();
    await pay(`bill:${bill('Power').id}`, 5_000);
    await pay(`card:${card('Red').id}`, 20_000);
    s.db.prepare('UPDATE payments SET changed = NULL').run();
    await remove('Power');
    await remove('Red');
    state = await s.ok('GET', '/api/state');
    expect([bill('Power').nextDue, card('Red').balanceCents]).toEqual([today, 50_000]);
  });
  it('refuses a date in the future and a payment that is gone', async () => {
    await addBill({ name: 'Power' });
    await pay(`bill:${bill('Power').id}`, 5_000);
    expect((await fix('Power', { amountCents: 5_000, paidOn: addDays(today, 1) })).statusCode).toBe(400);
    expect((await s.send('POST', '/api/payments/nothing/remove')).statusCode).toBe(404);
  });
});
