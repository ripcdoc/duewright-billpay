import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { monthOf, sourcesFor, todayIn } from '../src/money/index.ts';
import { openDatabase } from '../src/server/db.ts';
import { migrations } from '../src/server/migrations.ts';
import { getSetting } from '../src/server/store.ts';
import type { AppState, Transfer } from '../src/server/store.ts';
import { billInput, testServer } from './server.ts';

/** What has left checking, and what has not. All figures are invented. */
let s: ReturnType<typeof testServer>;
let state: AppState;
let me: string;
const today = todayIn(new Date(), 'America/New_York');
const day = Number(today.slice(8));
const send = async (method: 'POST' | 'PUT', url: string, body?: object) => (state = await s.ok(method, url, body));
const account = (name: string) => state.accounts.find((a) => a.name === name)!;
/** What is not in a checking balance yet. Money moved in only where a test is about that. */
const since = (name = 'Checking') => state.notInBalance[account(name).id] ?? null;
let count = 0;
const pay = (amountCents: number) => send('POST', '/api/pay', {
  id: (++count).toString(16).padStart(32, '0'), key: `bill:${state.bills[0]!.id}`, amountCents, paidOn: today, payerId: me, confirmation: null, duesCovered: 1 });
/** Checking holds $1,000. $80 goes to a bill and $50 to the vault. */
async function session() {
  await send('POST', '/api/session', { month: monthOf(today), payerId: me });
  await send('PUT', '/api/session/step', { step: 'plan', checkingCents: 100_000 });
  await send('POST', '/api/session/plan', { planId: 'normal', overrides: { emergencyCents: 5_000 }, saveAhead: {}, acceptShort: false });
  await pay(8_000);
  await send('POST', '/api/session/transfer', { accountId: account('Vault').id, done: true });
  await send('POST', '/api/session/finish', { skipRest: true });
}
beforeEach(async () => {
  s = testServer();
  me = (await s.setup()).json().me.id;
  await send('PUT', '/api/settings', { billDay: day, timeZone: 'America/New_York' });
  for (const [name, type] of [['Checking', 'checking'], ['Vault', 'vault']]) await send('POST', '/api/accounts', { name, type, lastFour: null, ableFeatures: false });
  await send('POST', '/api/funds', { kind: 'emergency', label: 'Emergency', accountId: account('Vault').id, targetCents: null });
  await send('POST', '/api/bills', billInput({ name: 'Power', expectedCents: 8_000, nextDue: today, dueDay: day }));
});
afterEach(() => s.close());

describe('money that has not left checking', () => {
  it('keeps back a savings transfer as well as payments, until each is ticked', async () => {
    expect(since()).toBeNull();
    await session();
    expect(state.uncleared.map((u) => [u.kind, u.label, u.cents])).toEqual([['payment', 'Power', 8_000], ['transfer', 'Moved to Vault', 5_000]]);
    expect(state.unclearedCents).toBe(13_000);
    const there = () => sourcesFor({ amountCents: 0, checkingCents: 100_000, unclearedCents: state.unclearedCents, unpaidCents: 0, livingCents: 0, funds: [] }).find((x) => x.kind === 'checking')!.availableCents;
    expect(there()).toBe(87_000);
    await send('POST', '/api/payments/cleared', { ids: [state.uncleared[1]!.id], cleared: true });
    expect(there()).toBe(92_000);
    const [moved] = (await s.send('GET', '/api/transfers')).json() as Transfer[];
    expect(moved!.cleared).toBe(1);
  });
  it('shows what is left after a session, and keeps the balance that was typed in', async () => {
    await session();
    expect(account('Checking').balanceCents).toBe(100_000);
    expect(since()).toEqual({ paidCents: 8_000, movedCents: 5_000, loadedCents: 0 });
    // A tick later on says nothing new about the balance, which was typed in before.
    await send('POST', '/api/payments/cleared', { ids: state.uncleared.map((u) => u.id), cleared: true });
    expect(since()).toEqual({ paidCents: 8_000, movedCents: 5_000, loadedCents: 0 });
  });
  it('starts again from a new balance, and takes off only what is not ticked', async () => {
    await session();
    const transfer = state.uncleared.find((u) => u.kind === 'transfer')!.id;
    await send('PUT', `/api/accounts/${account('Checking').id}/balance`, { realCents: 95_000, changes: {}, clearedIds: [transfer] });
    expect(since()).toEqual({ paidCents: 8_000, movedCents: 0, loadedCents: 0 });
    expect(state.uncleared.map((u) => u.label)).toEqual(['Power']);
    await send('POST', '/api/payments/cleared', { ids: [state.uncleared[0]!.id], cleared: true });
    await send('PUT', `/api/accounts/${account('Checking').id}/balance`, { realCents: 87_000, changes: {} });
    expect(since()).toEqual({ paidCents: 0, movedCents: 0, loadedCents: 0 });
  });
  it('asks about the transfer in the next session, and counts it once', async () => {
    await session();
    const [payment, transfer] = state.uncleared.map((u) => u.id);
    await send('POST', '/api/session', { month: state.nextSession, payerId: me });
    await send('PUT', '/api/session/step', { step: 'cleared', checkingCents: 200_000 });
    await send('PUT', '/api/session/step', { step: 'plan', clearedIds: [payment!] });
    expect(since()).toEqual({ paidCents: 0, movedCents: 5_000, loadedCents: 0 });
    await send('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: true });
    const row = s.db.prepare("SELECT progress FROM sessions WHERE status = 'active'").get() as { progress: string };
    expect(JSON.parse(row.progress).plan.moneyInCents).toBe(195_000);
    expect(state.uncleared.map((u) => u.id)).toEqual([transfer]);
  });
  it('leaves out money that never was in checking, and refuses an unknown id', async () => {
    await session();
    await send('POST', '/api/one-offs', { id: (++count).toString(16).padStart(32, '0'), label: 'Tow', amountCents: 1_000, source: 'emergency', paidOn: today, payerId: me, confirmation: null });
    expect(state.unclearedCents).toBe(13_000);
    expect((await s.send('POST', '/api/payments/cleared', { ids: ['nope'], cleared: true })).statusCode).toBe(404);
  });
});

describe('with a second checking account, such as a prepaid card', () => {
  const add = (over: object = {}) => send('POST', '/api/accounts', { name: 'Prepaid', type: 'checking', lastFour: null, ableFeatures: false, ...over });
  const balance = (name: string, realCents: number) => send('PUT', `/api/accounts/${account(name).id}/balance`, { realCents, changes: {} });
  const choose = (name: string) => send('POST', `/api/accounts/${account(name).id}/pays-bills`);
  /** Two accounts that were both there before anyone could say which one pays the bills. */
  const forget = () => { s.db.exec("DELETE FROM settings WHERE key = 'billsFrom'"); };

  it('keeps the account in use, stores the session balance in it, and takes payments off it only', async () => {
    await add();
    expect(state.billsFrom).toBe(account('Checking').id);
    await balance('Prepaid', 3_000);
    await session();
    expect([account('Checking').balanceCents, account('Prepaid').balanceCents]).toEqual([100_000, 3_000]);
    expect(since()).toEqual({ paidCents: 8_000, movedCents: 5_000, loadedCents: 0 });
    // The other account's balance says nothing about what has left this one.
    await send('POST', '/api/payments/cleared', { ids: state.uncleared.map((u) => u.id), cleared: true });
    await balance('Prepaid', 2_000);
    expect(since()).toEqual({ paidCents: 8_000, movedCents: 5_000, loadedCents: 0 });
    const [moved] = (await s.send('GET', '/api/transfers')).json() as Transfer[];
    expect(moved!.from).toBe('Checking');
  });
  it('takes the finished session off when the account is chosen later, also what was ticked by then', async () => {
    await add();
    forget();
    await balance('Checking', 100_000);
    await session();
    await send('POST', '/api/payments/cleared', { ids: state.uncleared.map((u) => u.id), cleared: true });
    // As a database from 0.20.0 holds them.
    s.db.exec('UPDATE payments SET in_balance = 1; UPDATE transfers SET in_balance = 1');
    await choose('Checking');
    expect(since()).toEqual({ paidCents: 8_000, movedCents: 5_000, loadedCents: 0 });
  });
  it('is not known until someone says, and then shows the finished session', async () => {
    await add();
    forget();
    await balance('Checking', 100_000);
    await session();
    expect([state.billsFrom, since(), state.unclearedCents]).toEqual([null, { paidCents: 0, movedCents: 0, loadedCents: 0 }, 13_000]);
    await choose('Checking');
    expect(since()).toEqual({ paidCents: 8_000, movedCents: 5_000, loadedCents: 0 });
    // What was paid so far stays with the account it came from.
    await balance('Prepaid', 4_000);
    await choose('Prepaid');
    expect([since(), since('Prepaid')]).toEqual([{ paidCents: 8_000, movedCents: 5_000, loadedCents: 0 }, { paidCents: 0, movedCents: 0, loadedCents: 0 }]);
    expect(state.unclearedCents).toBe(0);
    expect((await s.send('POST', `/api/accounts/${account('Vault').id}/pays-bills`)).statusCode).toBe(400);
  });
  it('takes a payment off the account it came from, or off none, and leaves the session money alone', async () => {
    await add();
    await balance('Prepaid', 9_000);
    for (const name of ['Water', 'Gas']) await send('POST', '/api/bills', billInput({ name, expectedCents: 1_000, nextDue: today, dueDay: day }));
    await send('POST', '/api/session', { month: monthOf(today), payerId: me });
    await send('PUT', '/api/session/step', { step: 'plan', checkingCents: 100_000 });
    await send('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: false });
    const left = state.session!.leftCents;
    const from = (name: string, paidFrom?: string) => send('POST', '/api/pay', { id: (++count).toString(16).padStart(32, '0'), key: `bill:${state.bills.find((b) => b.name === name)!.id}`,
      amountCents: name === 'Power' ? 8_000 : 1_000, paidOn: today, payerId: me, confirmation: null, duesCovered: 1, ...(paidFrom && { paidFrom }) });
    await from('Power', `account:${account('Prepaid').id}`);
    await from('Water', 'untracked');
    await from('Gas');
    expect([since()!.paidCents, since('Prepaid')!.paidCents, state.unclearedCents]).toEqual([1_000, 8_000, 1_000]);
    // Money kept for the two bills was not needed.
    expect(state.session!.leftCents).toBe(left + 9_000);
    expect(state.session!.items!.every((i) => i.status === 'paid')).toBe(true);
    await send('POST', '/api/session/finish', { skipRest: false });
    // The other account asks about its own payment when its balance is entered.
    expect(state.uncleared.filter((u) => u.accountId === account('Prepaid').id).map((u) => u.label)).toEqual(['Power']);
    await send('PUT', `/api/accounts/${account('Prepaid').id}/balance`, { realCents: 1_000, changes: {}, clearedIds: [state.uncleared.find((u) => u.label === 'Power')!.id] });
    expect([since()!.paidCents, since('Prepaid')!.paidCents]).toEqual([1_000, 0]);
    const report = (await s.send('GET', `/api/reports/${monthOf(today)}`)).json() as { payments: Array<{ label: string; source: string; account: string | null }> };
    expect(report.payments.map((p) => [p.label, p.source, p.account])).toEqual([['Power', 'checking', 'Prepaid'], ['Water', 'other', null], ['Gas', 'checking', 'Checking']]);
    // The list of payments says the same, also once the account is closed.
    const listed = async () => ((await s.send('GET', '/api/payments')).json() as Array<{ label: string; account: string | null }>).map((p) => [p.label, p.account]).sort();
    const all = [['Gas', 'Checking'], ['Power', 'Prepaid'], ['Water', null]];
    expect(await listed()).toEqual(all);
    s.db.prepare("UPDATE accounts SET closed_on = ? WHERE name = 'Prepaid'").run(today);
    expect(await listed()).toEqual(all);
    // Recorded before accounts were kept: it counts as from the usual one.
    s.db.prepare("UPDATE payments SET account_id = NULL WHERE label = 'Gas'").run();
    expect(await listed()).toEqual(all);
  });
  it('pays a bill from a savings item, and puts it back when the payment is removed', async () => {
    const vault = () => [account('Vault').balanceCents, state.funds[0]!.balanceCents];
    await send('PUT', `/api/accounts/${account('Vault').id}/balance`, { realCents: 20_000, changes: { [state.funds[0]!.id]: 20_000 } });
    await balance('Checking', 100_000);
    const paidFrom = `fund:${state.funds[0]!.id}`;
    const body = { id: 'a'.repeat(32), key: `bill:${state.bills[0]!.id}`, amountCents: 8_000, paidOn: today, payerId: me, confirmation: null, duesCovered: 1, paidFrom };
    expect((await s.send('POST', '/api/pay', { ...body, amountCents: 30_000 })).statusCode).toBe(400);
    expect(vault()).toEqual([20_000, 20_000]);
    await send('POST', '/api/pay', body);
    expect([vault(), since()!.paidCents, state.unclearedCents]).toEqual([[12_000, 12_000], 0, 0]);
    expect((await s.send('GET', '/api/payments')).json()).toMatchObject([{ fromFundCents: 8_000, savings: 'Vault' }]);
    expect((await s.send('PUT', `/api/payments/${body.id}`, { amountCents: 25_000, paidOn: today, payerId: me, confirmation: null })).statusCode).toBe(400);
    await send('POST', `/api/payments/${body.id}/remove`);
    expect([vault(), state.bills[0]!.nextDue]).toEqual([[20_000, 20_000], today]);
    expect((await s.send('POST', '/api/pay', { ...body, paidFrom: 'fund:nope' })).statusCode).toBe(404);
    expect((await s.send('POST', '/api/pay', { ...body, paidFrom: `account:${account('Vault').id}` })).statusCode).toBe(404);
  });
  it("leaves a bill's own savings alone when all of it was paid from somewhere else", async () => {
    await send('POST', '/api/accounts', { name: 'Big bills', type: 'savings', lastFour: null, ableFeatures: false });
    await send('POST', '/api/bills', billInput({ name: 'Tax', expectedCents: 6_000, everyMonths: 12, nextDue: today, dueDay: day, saveAhead: true, heldIn: account('Big bills').id }));
    const fund = () => state.funds.find((f) => f.label === 'Tax')!;
    await send('PUT', `/api/accounts/${account('Big bills').id}/balance`, { realCents: 6_000, changes: { [fund().id]: 6_000 } });
    const id = 'b'.repeat(32);
    await send('POST', '/api/pay', { id, key: `bill:${fund().billId}`, amountCents: 6_000, paidOn: today, payerId: me, confirmation: null, duesCovered: 1, paidFrom: 'untracked' });
    expect(fund().balanceCents).toBe(6_000);
    await send('PUT', `/api/payments/${id}`, { amountCents: 6_000, paidOn: today, payerId: me, confirmation: null, paidFrom: `fund:${fund().id}` });
    expect([fund().balanceCents, account('Big bills').balanceCents]).toEqual([0, 0]);
    await send('POST', `/api/payments/${id}/remove`);
    expect([fund().balanceCents, account('Big bills').balanceCents]).toEqual([6_000, 6_000]);
  });
  it('corrects where a payment came from after the session is finished', async () => {
    await add();
    await balance('Prepaid', 9_000);
    await session();
    const id = '1'.padStart(32, '0').slice(0, 31) + count.toString(16);
    const fix = (paidFrom?: string) => send('PUT', `/api/payments/${id}`, { amountCents: 8_000, paidOn: today, payerId: me, confirmation: null, ...(paidFrom && { paidFrom }) });
    const paid = () => [since()!.paidCents, since('Prepaid')!.paidCents, account('Vault').balanceCents, state.funds[0]!.balanceCents];
    const key = async () => ((await s.send('GET', '/api/payments')).json() as Array<{ id: string; paidFrom: string }>).find((p) => p.id === id)!.paidFrom;
    await send('PUT', `/api/accounts/${account('Vault').id}/balance`, { realCents: 10_000, changes: { [state.funds[0]!.id]: 5_000 } });
    expect(await key()).toBe(`account:${account('Checking').id}`);
    await fix(`account:${account('Prepaid').id}`);
    expect(paid()).toEqual([0, 8_000, 10_000, 10_000]);
    await fix(`fund:${state.funds[0]!.id}`);
    expect(paid()).toEqual([0, 0, 2_000, 2_000]);
    expect(await key()).toBe(`fund:${state.funds[0]!.id}`);
    await fix('untracked');
    expect(paid()).toEqual([0, 0, 10_000, 10_000]);
    await fix();
    expect(await key()).toBe('untracked');
    await fix(`account:${account('Checking').id}`);
    expect(paid()).toEqual([8_000, 0, 10_000, 10_000]);
  });
  it('counts loading the card from savings as moving money, until its balance is entered again', async () => {
    await add();
    await send('PUT', `/api/accounts/${account('Vault').id}/balance`, { realCents: 20_000, changes: { [state.funds[0]!.id]: 20_000 } });
    const load = (cents: number) => ({ fundId: state.funds[0]!.id, cents });
    await send('POST', `/api/accounts/${account('Prepaid').id}/load`, load(5_000));
    expect([account('Vault').balanceCents, state.funds[0]!.balanceCents, account('Prepaid').balanceCents]).toEqual([15_000, 15_000, 0]);
    expect(since('Prepaid')).toEqual({ paidCents: 0, movedCents: 0, loadedCents: 5_000 });
    expect([state.uncleared, (await s.send('GET', '/api/payments')).json()]).toEqual([[], []]);
    expect((await s.send('POST', `/api/accounts/${account('Prepaid').id}/load`, load(50_000))).statusCode).toBe(400);
    await balance('Prepaid', 5_000);
    expect(since('Prepaid')!.loadedCents).toBe(0);
  });
  it('records something that came up from another account, without touching the month', async () => {
    await add();
    await balance('Prepaid', 9_000);
    const oneOff = (over: object) => ({ id: (++count).toString(16).padStart(32, '0'), label: 'Tow', amountCents: 1_000, source: 'checking', paidOn: today, payerId: me, confirmation: null, ...over });
    await send('POST', '/api/one-offs', oneOff({ paidFrom: `account:${account('Prepaid').id}` }));
    await send('POST', '/api/one-offs', oneOff({ paidFrom: 'untracked' }));
    expect([since('Prepaid')!.paidCents, state.unclearedCents]).toEqual([1_000, 0]);
    expect((await s.send('POST', '/api/one-offs', oneOff({ source: 'living', paidFrom: 'untracked' }))).statusCode).toBe(400);
  });
  it('moves to another account when chosen in its form, or when the old one is closed into it', async () => {
    await add({ paysBills: true });
    expect(state.billsFrom).toBe(account('Prepaid').id);
    await balance('Prepaid', 4_000);
    await send('POST', `/api/accounts/${account('Prepaid').id}/close`, { moveTo: account('Checking').id, newBalanceCents: 90_000 });
    expect(state.billsFrom).toBe(account('Checking').id);
    expect(since()).toEqual({ paidCents: 0, movedCents: 0, loadedCents: 0 });
  });
});

it('leaves the session alone when something was paid from an untracked account, also before anyone chose the usual one', async () => {
  await send('POST', '/api/accounts', { name: 'Second', type: 'checking', lastFour: null, ableFeatures: false });
  // As in records from before the app asked which account pays the bills.
  s.db.prepare("DELETE FROM settings WHERE key = 'billsFrom'").run();
  await send('POST', '/api/session', { month: monthOf(today), payerId: me });
  await send('PUT', '/api/session/step', { step: 'plan', checkingCents: 100_000 });
  await send('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: false });
  expect(state.billsFrom).toBeNull();
  const left = state.session!.leftCents;
  const oneOff = (over: object) => send('POST', '/api/one-offs', { id: (++count).toString(16).padStart(32, '0'), label: 'Tow', amountCents: 2_500, source: 'checking', paidOn: today, payerId: me, confirmation: null, ...over });
  await oneOff({ paidFrom: 'untracked' });
  expect(state.session!.leftCents).toBe(left);
  await oneOff({});
  expect(state.session!.leftCents).toBe(left! - 2_500);
});

describe('records from before version 15', () => {
  it('finds which of two accounts paid the bills, whenever its balance was entered', () => {
    for (const at of ['2030-01-02T10:00:00.000Z', '2030-01-03T10:05:00.000Z']) {
      expect(upgrade(at, { start: 100_000, second: 3_500 })).toEqual({ old: [1, 1], p: [0, 0], t: [0, 0], billsFrom: 'chk' });
    }
  });
  it('leaves it to be asked when the balances do not say, or both fit', () => {
    for (const second of [3_500, 100_000]) {
      expect(upgrade('2030-01-04T10:00:00.000Z', { start: second === 100_000 ? 100_000 : 70_000, second })).toEqual({ old: [1, 1], p: [0, 1], t: [0, 1], billsFrom: null });
    }
  });
  const upgrade = (balanceAt: string, two?: { start: number; second?: number }, more = '', in15 = '') => {
    const folder = mkdtempSync(join(tmpdir(), 'duewright-'));
    const file = join(folder, 'test.db');
    const old = openDatabase(file, migrations.filter((m) => m.version < 15));
    old.exec(`INSERT INTO people (id, name, created_at) VALUES ('a', 'Alex', '2030-01-01');
      INSERT INTO accounts (id, name, type, balance_cents, balance_on) VALUES ('chk', 'Checking', 'checking', 100000, '2030-01-03'), ('v', 'Vault', 'vault', 5000, '2030-01-03');
      INSERT INTO sessions (id, month, status, started_by, started_at, completed_at) VALUES ('s', '2030-01', 'completed', 'a', '2030-01-03T10:00:00.000Z', '2030-01-03T11:00:00.000Z');
      INSERT INTO payments (id, session_id, label, amount_cents, from_fund_cents, source, paid_on, paid_by, cleared) VALUES
        ('old', NULL, 'Old', 700, 0, 'checking', '2029-12-01', 'a', 1), ('p', 's', 'Power', 8000, 0, 'checking', '2030-01-03', 'a', 0);
      INSERT INTO transfers (id, from_account_id, to_account_id, amount_cents, reason, moved_on, moved_by) VALUES ('t', 'chk', 'v', 5000, 'Set aside', '2030-01-03', 'a');
      INSERT INTO audit_log (at, person_id, action, detail) VALUES ('${balanceAt}', 'a', 'balance', 'Entered $1,000.00 as the balance of "Checking"');`);
    if (two?.second !== undefined) old.exec(`INSERT INTO accounts (id, name, type, balance_cents, balance_on) VALUES ('pre', 'Prepaid', 'checking', ${two.second}, '2030-01-01'); UPDATE transfers SET from_account_id = NULL;`);
    if (two) old.exec(`UPDATE sessions SET progress = '{"checkingCents":${two.start},"transfers":{"v":"done"}}'; UPDATE transfers SET reason = 'Set aside for Emergency';`);
    old.exec(more);
    old.close();
    if (in15) {
      const at15 = openDatabase(file, migrations.filter((m) => m.version <= 15));
      at15.exec(in15);
      at15.close();
    }
    const db = openDatabase(file);
    const read = (table: string) => Object.fromEntries((db.prepare(`SELECT id, cleared, in_balance FROM ${table}`).all() as Array<{ id: string; cleared: number; in_balance: number }>).map((r) => [r.id, [r.cleared, r.in_balance]]));
    const result = { ...read('payments'), ...read('transfers'), ...(two && { billsFrom: getSetting(db, 'billsFrom') ?? null }) };
    db.close();
    rmSync(folder, { recursive: true });
    return result;
  };
  it('takes the last session off the balance entered in it', () => {
    expect(upgrade('2030-01-02T10:00:00.000Z')).toEqual({ old: [1, 1], p: [0, 0], t: [0, 0] });
  });
  it('also takes off what was ticked before the update, when the balance is still the one the session started from', () => {
    const ticked = "UPDATE payments SET cleared = 1; INSERT INTO payments (id, label, amount_cents, source, paid_on, paid_by, cleared) VALUES ('later', 'Tow', 900, 'checking', '2030-01-09', 'a', 1), ('before', 'Gas', 600, 'checking', '2030-01-02', 'a', 1);";
    const right = { old: [1, 1], before: [1, 1], p: [1, 0], later: [1, 0], t: [0, 0] };
    expect(upgrade('2030-01-02T10:00:00.000Z', { start: 100_000 }, ticked)).toEqual({ ...right, billsFrom: 'chk' });
    // The balance was typed in again by hand, but it is still the same one.
    for (const at of ['2030-01-02T10:00:00.000Z', '2030-01-04T10:00:00.000Z']) expect(upgrade(at, { start: 100_000, second: 3_500 }, ticked)).toEqual({ ...right, billsFrom: 'chk' });
    // A newer balance may already have them taken off.
    expect(upgrade('2030-01-04T10:00:00.000Z', { start: 70_000 }, ticked)).toMatchObject({ p: [1, 1], later: [1, 1] });
  });
  it('repairs a database that 0.21.0 already upgraded, also when a transfer was ticked in 0.20.0', () => {
    const between = "UPDATE payments SET cleared = 1; UPDATE transfers SET cleared = 1, in_balance = 1;";
    expect(upgrade('2030-01-04T10:00:00.000Z', { start: 100_000, second: 3_500 }, '', between)).toEqual({ old: [1, 1], p: [1, 0], t: [1, 0], billsFrom: 'chk' });
  });
  it('takes nothing off a balance entered by hand after that', () => {
    expect(upgrade('2030-01-04T10:00:00.000Z')).toEqual({ old: [1, 1], p: [0, 1], t: [0, 1] });
  });
});
