import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { monthOf, sourcesFor, todayIn } from '../src/money/index.ts';
import { openDatabase } from '../src/server/db.ts';
import { migrations } from '../src/server/migrations.ts';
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
    expect(state.notInBalance).toBeNull();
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
    expect(state.notInBalance).toEqual({ paidCents: 8_000, movedCents: 5_000 });
    // A tick later on says nothing new about the balance, which was typed in before.
    await send('POST', '/api/payments/cleared', { ids: state.uncleared.map((u) => u.id), cleared: true });
    expect(state.notInBalance).toEqual({ paidCents: 8_000, movedCents: 5_000 });
  });
  it('starts again from a new balance, and takes off only what is not ticked', async () => {
    await session();
    const transfer = state.uncleared.find((u) => u.kind === 'transfer')!.id;
    await send('PUT', `/api/accounts/${account('Checking').id}/balance`, { realCents: 95_000, changes: {}, clearedIds: [transfer] });
    expect(state.notInBalance).toEqual({ paidCents: 8_000, movedCents: 0 });
    expect(state.uncleared.map((u) => u.label)).toEqual(['Power']);
    await send('POST', '/api/payments/cleared', { ids: [state.uncleared[0]!.id], cleared: true });
    await send('PUT', `/api/accounts/${account('Checking').id}/balance`, { realCents: 87_000, changes: {} });
    expect(state.notInBalance).toEqual({ paidCents: 0, movedCents: 0 });
  });
  it('asks about the transfer in the next session, and counts it once', async () => {
    await session();
    const [payment, transfer] = state.uncleared.map((u) => u.id);
    await send('POST', '/api/session', { month: state.nextSession, payerId: me });
    await send('PUT', '/api/session/step', { step: 'cleared', checkingCents: 200_000 });
    await send('PUT', '/api/session/step', { step: 'plan', clearedIds: [payment!] });
    expect(state.notInBalance).toEqual({ paidCents: 0, movedCents: 5_000 });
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

describe('records from before version 15', () => {
  const upgrade = (balanceAt: string) => {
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
    old.close();
    const db = openDatabase(file);
    const read = (table: string) => Object.fromEntries((db.prepare(`SELECT id, cleared, in_balance FROM ${table}`).all() as Array<{ id: string; cleared: number; in_balance: number }>).map((r) => [r.id, [r.cleared, r.in_balance]]));
    const result = { ...read('payments'), ...read('transfers') };
    db.close();
    rmSync(folder, { recursive: true });
    return result;
  };
  it('takes the last session off the balance entered in it', () => {
    expect(upgrade('2030-01-02T10:00:00.000Z')).toEqual({ old: [1, 1], p: [0, 0], t: [0, 0] });
  });
  it('takes nothing off a balance entered by hand after that', () => {
    expect(upgrade('2030-01-04T10:00:00.000Z')).toEqual({ old: [1, 1], p: [0, 1], t: [0, 1] });
  });
});
