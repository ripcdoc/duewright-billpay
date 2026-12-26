import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, addMonths, monthOf, todayIn } from '../src/money/index.ts';
import type { AppState, Transfer } from '../src/server/store.ts';
import { billInput, testServer } from './server.ts';

/** All figures and notes are invented. */
let s: ReturnType<typeof testServer>;
let state: AppState;
let me: string;
const today = todayIn(new Date(), 'America/New_York');
const day = Number(today.slice(8));
const account = (name: string) => state.accounts.find((a) => a.name === name)!;
const bill = (name: string) => state.bills.find((b) => b.name === name)!;
const fund = (label: string) => state.funds.find((f) => f.label === label)!;
const send = async (method: 'POST' | 'PUT', url: string, body?: object) => (state = await s.ok(method, url, body));
const addAccount = (name: string, type: string) => send('POST', '/api/accounts', { name, type, lastFour: null, ableFeatures: false });
const fill = (name: string, cents: number, label: string) =>
  send('PUT', `/api/accounts/${account(name).id}/balance`, { realCents: account(name).balanceCents + cents, changes: { [fund(label).id]: cents } });
const tax = (over: object = {}) => billInput({ name: 'Tax', priority: 'required', everyMonths: 12, expectedCents: 60_000, saveAhead: true, heldIn: account('Savings').id, nextDue: today, dueDay: day, ...over });
const transfers = async () => (await s.send('GET', '/api/transfers')).json() as Transfer[];
const brief = async () => (await transfers()).map((t) => [t.from, t.to, t.cents, t.reason]);
let count = 0;
const pay = (key: string, amountCents: number) =>
  send('POST', '/api/pay', { id: (++count).toString(16).padStart(32, '0'), key, amountCents, paidOn: today, payerId: me, confirmation: null, duesCovered: 1 });

beforeEach(async () => {
  s = testServer();
  me = (await s.setup()).json().me.id;
  await send('PUT', '/api/settings', { billDay: day, timeZone: 'America/New_York' });
  await addAccount('Checking', 'checking');
  await addAccount('Savings', 'savings');
  await addAccount('Vault', 'vault');
  await send('POST', '/api/funds', { kind: 'emergency', label: 'Emergency', accountId: account('Vault').id, targetCents: null });
});
afterEach(() => s.close());

describe('dated notes', () => {
  beforeEach(async () => {
    await send('POST', '/api/bills', billInput());
    await send('POST', '/api/cards', { name: 'Red', lastFour: null, website: null, phone: null, balanceCents: 0, minimumCents: 0, aprBasisPoints: null, dueDay: null });
  });
  const key = () => `bill:${bill('Sample power').id}`;

  it('keeps every note on a bill or card, newest first, and who wrote it', async () => {
    await send('POST', '/api/bill-notes', { key: key(), note: ' Called, they waived the fee ', notedOn: today });
    await send('POST', '/api/bill-notes', { key: key(), note: 'Older', notedOn: addDays(today, -9) });
    await send('POST', '/api/bill-notes', { key: `card:${state.cards[0]!.id}`, note: 'New card sent', notedOn: today });
    expect(state.billNotes.filter((n) => n.key === key()).map((n) => [n.note, n.notedOn, n.notedBy])).toEqual([['Called, they waived the fee', today, 'Alex'], ['Older', addDays(today, -9), 'Alex']]);
    expect(state.billNotes).toHaveLength(3);
    // The notes box on the bill is something else.
    expect(bill('Sample power').notes).toBeNull();
  });
  it('corrects and removes a note, and keeps the old words in the history', async () => {
    await send('POST', '/api/bill-notes', { key: key(), note: 'Wrong', notedOn: today });
    const url = `/api/bill-notes/${state.billNotes[0]!.id}`;
    await send('PUT', url, { note: 'Right', notedOn: addDays(today, -1) });
    expect(state.billNotes).toMatchObject([{ note: 'Right', notedOn: addDays(today, -1) }]);
    await send('POST', `${url}/remove`);
    expect(state.billNotes).toEqual([]);
    const log = (await s.send('GET', '/api/audit')).body;
    expect(log).toContain('it said: Wrong');
    expect(log).toContain('it said: Right');
    expect((await s.send('POST', `${url}/remove`)).statusCode).toBe(404);
  });
  it('refuses an empty note, a date to come, and a bill that is not there', async () => {
    for (const [over, status] of [[{ note: '  ' }, 400], [{ notedOn: addDays(today, 2) }, 400], [{ notedOn: '2030-02-30' }, 400], [{ key: 'bill:nope' }, 404]] as const) {
      expect((await s.send('POST', '/api/bill-notes', { key: key(), note: 'x', notedOn: today, ...over })).statusCode).toBe(status);
    }
  });
});

describe('transfer history', () => {
  it('lists savings moved in a session, between accounts and out to a bill, and follows a correction', async () => {
    await send('POST', '/api/bills', tax({ nextDue: `${addMonths(monthOf(today), 6)}-01`, dueDay: 1 }));
    await send('POST', '/api/session', { month: monthOf(today), payerId: me });
    await send('PUT', '/api/session/step', { step: 'plan', checkingCents: 500_000 });
    await send('POST', '/api/session/plan', { planId: 'normal', overrides: { emergencyCents: 2_000 }, saveAhead: {}, acceptShort: true });
    const saved = state.session!.transfers.find((t) => t.accountId === account('Savings').id)!.totalCents;
    for (const t of state.session!.transfers) await send('POST', '/api/session/transfer', { accountId: t.accountId, done: t.accountId === account('Savings').id });
    // What was not moved is not in the list.
    expect(await brief()).toEqual([['Checking', 'Savings', saved, 'Set aside for Tax']]);
    await send('POST', '/api/session/finish', { skipRest: true });

    await fill('Vault', 30_000, 'Emergency');
    await send('POST', '/api/funds/move', { from: fund('Emergency').id, to: fund('Tax').id, cents: 1_500 });
    expect((await brief())[0]).toEqual(['Vault', 'Savings', 1_500, 'Emergency to Tax']);

    await pay(`bill:${bill('Tax').id}`, 1_000);
    const paid = (await transfers()).find((t) => t.paid)!;
    expect(paid).toMatchObject({ from: 'Savings', to: null, cents: 1_000, reason: 'Tax', movedBy: 'Alex' });
    await send('POST', `/api/payments/${paid.id}/remove`);
    expect((await transfers()).some((t) => t.paid)).toBe(false);
  });
  it('lists savings that change account only when the money was really moved', async () => {
    await send('POST', '/api/bills', tax());
    await fill('Savings', 20_000, 'Tax');
    const url = `/api/bills/${bill('Tax').id}`;
    await send('PUT', url, { ...tax({ heldIn: account('Vault').id }), savingsMove: 'already' });
    expect(await brief()).toEqual([]);
    await send('PUT', url, { ...tax(), savingsMove: 'moved' });
    expect(await brief()).toEqual([['Vault', 'Savings', 20_000, 'Savings for Tax']]);
  });
  it('lists emergency money taken for a session, a one-off paid from it, and a closed account', async () => {
    await fill('Vault', 30_000, 'Emergency');
    await send('POST', '/api/one-offs', { id: (++count).toString(16).padStart(32, '0'), label: 'Tow truck', amountCents: 4_000, source: 'emergency', paidOn: today, payerId: me, confirmation: null });
    await send('POST', '/api/session', { month: monthOf(today), payerId: me });
    await send('PUT', '/api/session/step', { step: 'plan', checkingCents: 0 });
    await send('POST', '/api/session/emergency', { cents: 6_000 });
    expect(await brief()).toEqual([['Vault', 'Checking', 6_000, 'Emergency money, to help cover the bills'], ['Vault', null, 4_000, 'Tow truck']]);
    await send('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: true });
    await send('POST', '/api/session/finish', { skipRest: true });
    await send('POST', `/api/accounts/${account('Vault').id}/close`, { moveTo: account('Savings').id, newBalanceCents: 20_000 });
    expect((await brief())[0]).toEqual(['Vault', 'Savings', 20_000, 'Closed Vault']);
  });
  it('leaves an ordinary payment from checking out', async () => {
    await send('POST', '/api/bills', billInput());
    await pay(`bill:${bill('Sample power').id}`, 5_000);
    expect(await brief()).toEqual([]);
  });
});

describe('putting emergency money back', () => {
  const use = (cents: number) => send('POST', '/api/one-offs', { id: (++count).toString(16).padStart(32, '0'), label: 'Repair', amountCents: cents, source: 'emergency', paidOn: today, payerId: me, confirmation: null });

  it('offers it only after money was used, keeps the choice, and changes no plan', async () => {
    await fill('Vault', 30_000, 'Emergency');
    expect(state.refill).toEqual({ dueCents: 0, monthlyCents: null });
    expect((await s.send('PUT', '/api/emergency-refill', { monthlyCents: 500 })).statusCode).toBe(400);
    await use(12_000);
    expect(state.refill).toEqual({ dueCents: 12_000, monthlyCents: null });
    const plans = state.plans;
    await send('PUT', '/api/emergency-refill', { monthlyCents: 2_000 });
    expect(state.refill).toEqual({ dueCents: 12_000, monthlyCents: 2_000 });
    expect(state.plans).toEqual(plans);
    await use(1_000);
    expect(state.refill).toEqual({ dueCents: 13_000, monthlyCents: 2_000 });
  });
  it('ends when the money is back, and asks again after the next emergency', async () => {
    await fill('Vault', 30_000, 'Emergency');
    await use(12_000);
    await send('PUT', '/api/emergency-refill', { monthlyCents: 2_000 });
    await fill('Vault', 12_000, 'Emergency');
    expect(state.refill).toEqual({ dueCents: 0, monthlyCents: null });
    await use(3_000);
    expect(state.refill).toEqual({ dueCents: 3_000, monthlyCents: null });
  });
  it('never asks for more than the goal has room for', async () => {
    await fill('Vault', 30_000, 'Emergency');
    await use(12_000);
    await send('PUT', `/api/funds/${fund('Emergency').id}`, { label: 'Emergency', accountId: account('Vault').id, targetCents: 20_000 });
    expect(state.refill.dueCents).toBe(2_000);
  });
});
