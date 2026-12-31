import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, addMonths, dateInMonth, monthOf, todayIn } from '../src/money/index.ts';
import { exportData } from '../src/server/backup.ts';
import type { AppState, BillInput } from '../src/server/store.ts';
import { billInput, testServer } from './server.ts';

let s: ReturnType<typeof testServer>;
let me: string;
const today = todayIn(new Date(), 'America/New_York');
const month = monthOf(today);
const billDay = Number(today.slice(8));
let count = 0;
const paymentId = () => (++count).toString(16).padStart(32, '0');

const due = (date: string): Partial<BillInput> => ({ nextDue: date, dueDay: Number(date.slice(8)) });
const find = (state: AppState, name: string) => state.bills.find((b) => b.name === name)!;
const item = (state: AppState, label: string) => state.session!.items!.find((i) => i.label === label)!;
const payFor = (key: string, amountCents: number, over: object = {}) =>
  ({ id: paymentId(), key, amountCents, paidOn: today, payerId: me, confirmation: null, duesCovered: 1, ...over });
const agree = (over: object = {}) => ({ planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: false, ...over });

/** Power is due today. Insurance is due in six months and has $100 of $600 saved, held in savings with $500 of emergency money. */
beforeEach(async () => {
  s = testServer();
  me = (await s.setup()).json().me.id;
  await s.ok('PUT', '/api/settings', { billDay, timeZone: 'America/New_York' });
  const savings = (await s.ok('POST', '/api/accounts', { name: 'Savings', type: 'savings', lastFour: null, ableFeatures: true })).accounts[0]!.id;
  await s.ok('POST', '/api/funds', { kind: 'emergency', label: 'Emergency', accountId: savings, targetCents: 100_000 });
  await s.ok('POST', '/api/bills', billInput({ name: 'Power', expectedCents: 8_000, ...due(today) }));
  // Never before that month's bill day, or the session before it would pay this bill.
  const later = dateInMonth(addMonths(month, 5), billDay);
  const state = await s.ok('POST', '/api/bills', billInput({
    name: 'Insurance', priority: 'required', everyMonths: 6, expectedCents: 60_000, saveAhead: true, heldIn: savings, ...due(later) }));
  const [emergency, portion] = ['emergency', 'bill'].map((k) => state.funds.find((f) => f.kind === k)!.id) as [string, string];
  await s.ok('PUT', `/api/accounts/${savings}/balance`, { realCents: 60_000, changes: { [emergency]: 50_000, [portion]: 10_000 } });
  await s.ok('POST', '/api/cards', { name: 'Blue', lastFour: null, website: null, phone: null, balanceCents: 30_000, minimumCents: 2_500, aprBasisPoints: 1_999, dueDay: null });
  await s.ok('PUT', '/api/plans/normal', { name: 'Normal', settings: { livingCents: 20_000, holidayCents: 0, unexpectedCents: 0, emergencyCents: 0, extraCard: { mode: 'rest' } } });
});
afterEach(() => s.close());

async function ready(checkingCents = 60_000) {
  await s.ok('POST', '/api/session', { month, payerId: me });
  await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents });
}

describe('a bill session', () => {
  it('goes from start to finish, saving every step', async () => {
    await ready();
    let state = await s.ok('POST', '/api/session/plan', agree());
    expect(state.session!.items!.map((i) => [i.label, i.status])).toEqual([['Power', 'pending'], ['Blue', 'pending']]);
    const transfer = state.session!.transfers[0]!;
    expect(transfer.totalCents).toBeGreaterThan(0);
    state = await s.ok('POST', '/api/pay', payFor(item(state, 'Power').key, 9_000));
    expect(find(state, 'Power').nextDue! > today).toBe(true);
    // The real bill was $10 more, so the suggestion for the card drops by $10.
    const left = 60_000 - 9_000 - transfer.totalCents - 20_000;
    expect(item(state, 'Blue').suggestedCents).toBe(Math.min(30_000, left));
    expect((await s.ok('GET', '/api/state')).session).toEqual(state.session);

    expect((await s.send('POST', '/api/session/finish', { skipRest: false })).json().message).toMatch(/Blue, the savings transfer/);
    state = await s.ok('POST', '/api/pay', payFor(item(state, 'Blue').key, 5_000));
    expect(state.cards[0]!.balanceCents).toBe(25_000);
    state = await s.ok('POST', '/api/session/transfer', { accountId: transfer.accountId, done: true });
    expect(state.accounts[0]!.balanceCents).toBe(60_000 + transfer.totalCents);
    expect(state.funds.reduce((n, f) => n + f.balanceCents, 0)).toBe(state.accounts[0]!.balanceCents);
    state = await s.ok('POST', '/api/session/finish', { skipRest: false });
    expect(state).toMatchObject({ session: null, completedMonths: [month], nextSession: addMonths(month, 1), unclearedCents: 14_000 + transfer.totalCents });
    expect((await s.send('POST', '/api/session', { month, payerId: me })).statusCode).toBe(409);
  });
  it('allows one session at a time and records a payment sent twice only once', async () => {
    await ready();
    expect((await s.send('POST', '/api/session', { month: addMonths(month, 1), payerId: me })).statusCode).toBe(409);
    const state = await s.ok('POST', '/api/session/plan', agree());
    const payment = payFor(item(state, 'Power').key, 8_000);
    await s.ok('POST', '/api/pay', payment);
    await s.ok('POST', '/api/pay', payment);
    expect(s.db.prepare('SELECT count(*) AS n FROM payments').get()).toEqual({ n: 1 });
    expect((await s.send('POST', '/api/pay', { ...payment, id: paymentId() })).statusCode).toBe(409);
  });
  it('needs a clear yes before saving less or going short, and reports the exact shortfall', async () => {
    await ready(9_000);
    expect((await s.send('POST', '/api/session/plan', agree())).statusCode).toBe(409);
    const state = await s.ok('POST', '/api/session/plan', agree({ acceptShort: true }));
    expect(item(state, 'Blue')).toMatchObject({ plannedCents: 2_500, reservedCents: 1_000, shortCents: 1_500 });
    expect((await s.send('POST', '/api/session/step', { step: 'pay' })).statusCode).toBe(404);
  });
  it('takes a payment back exactly', async () => {
    const paidFromSavings = await s.ok('PUT', `/api/bills/${find(await s.ok('GET', '/api/state'), 'Insurance').id}`, billInput({
      name: 'Insurance', priority: 'required', everyMonths: 6, expectedCents: 12_000, saveAhead: true,
      heldIn: (await s.ok('GET', '/api/state')).accounts[0]!.id, ...due(today) }));
    await ready();
    const start = await s.ok('POST', '/api/session/plan', agree());
    const key = `bill:${find(paidFromSavings, 'Insurance').id}`;
    const paid = await s.ok('POST', '/api/pay', payFor(key, 12_000));
    expect(paid.funds.find((f) => f.kind === 'bill')!.balanceCents).toBe(0);
    expect(paid.unclearedCents).toBe(2_000);
    const undone = await s.ok('POST', '/api/session/undo', { key });
    for (const part of ['bills', 'funds', 'accounts', 'cards', 'session', 'unclearedCents'] as const) expect(undone[part], part).toEqual(start[part]);
  });
  it('suggests the whole statement, lowers it by what is paid, and puts it back with an undo', async () => {
    const green = { name: 'Green', lastFour: null, website: null, phone: null, balanceCents: 20_000, minimumCents: 1_000, aprBasisPoints: 900, dueDay: null, limitCents: 50_000 };
    const id = (await s.ok('POST', '/api/cards', green)).cards.find((c) => c.name === 'Green')!.id;
    await ready();
    await s.ok('PUT', '/api/session/step', { step: 'plan', card: { id, balanceCents: 20_000, minimumCents: 1_000, statementCents: 6_000 } });
    const start = await s.ok('POST', '/api/session/plan', agree());
    expect(item(start, 'Green').suggestedCents).toBe(6_000);
    const key = `card:${id}`;
    const paid = await s.ok('POST', '/api/pay', payFor(key, 4_000));
    expect(paid.cards.find((c) => c.id === id)).toMatchObject({ balanceCents: 16_000, statementCents: 2_000, limitCents: 50_000 });
    expect((await s.ok('POST', '/api/session/undo', { key })).cards).toEqual(start.cards);
  });
  it('keeps the reason for an unusual amount with the payment, in the history and in the report', async () => {
    await ready();
    const start = await s.ok('POST', '/api/session/plan', agree());
    await s.ok('POST', '/api/pay', { ...payFor(item(start, 'Power').key, 20_000), note: 'Cold month' });
    expect((await s.send('GET', '/api/payments')).json()[0]).toMatchObject({ label: 'Power', note: 'Cold month' });
    expect((await s.send('GET', '/api/audit')).body).toContain('Not the usual amount: Cold month');
    await s.ok('POST', '/api/session/finish', { skipRest: true });
    expect((await s.send('GET', `/api/reports/${month}`)).json().payments[0]).toMatchObject({ amountCents: 20_000, note: 'Cold month' });
  });
  it('keeps a skipped bill owed, and keeps its money away from the cards', async () => {
    await ready();
    let state = await s.ok('POST', '/api/session/plan', agree());
    const before = item(state, 'Blue').suggestedCents;
    state = await s.ok('POST', '/api/session/skip', { key: item(state, 'Power').key, reason: 'Wrong amount' });
    expect(item(state, 'Power')).toMatchObject({ status: 'skipped', reason: 'Wrong amount' });
    expect(item(state, 'Blue').suggestedCents).toBe(before);
    state = await s.ok('POST', '/api/session/finish', { skipRest: true });
    expect(find(state, 'Power').nextDue).toBe(today);
    // Paid a few days later, on its own, without opening the session again.
    const sessions = s.db.prepare('SELECT * FROM sessions').all();
    state = await s.ok('POST', '/api/pay', payFor(`bill:${find(state, 'Power').id}`, 8_000));
    expect(find(state, 'Power').nextDue! > today).toBe(true);
    expect(s.db.prepare('SELECT * FROM sessions').all()).toEqual(sessions);
  });
  it('moves emergency money in once, and remembers it needs putting back', async () => {
    await ready(1_000);
    const state = await s.ok('POST', '/api/session/emergency', { cents: 20_000 });
    expect(state).toMatchObject({ emergencyUsedCents: 20_000, session: { addedCents: 20_000 } });
    expect(state.accounts[0]!.balanceCents).toBe(40_000);
    expect((await s.send('POST', '/api/session/cancel')).statusCode).toBe(400);
  });
  it('can be dropped before anything is paid', async () => {
    await ready();
    expect((await s.ok('POST', '/api/session/cancel')).session).toBeNull();
    await s.ok('POST', '/api/session', { month, payerId: me });
  });
});

describe('between sessions', () => {
  const oneOff = (over: object = {}) => ({ id: paymentId(), label: 'Tow truck', amountCents: 6_000, source: 'checking', paidOn: today, payerId: me, confirmation: null, ...over });
  it('records a one-off without touching an open session list, but counts the money', async () => {
    await ready();
    const before = await s.ok('POST', '/api/session/plan', agree());
    const after = await s.ok('POST', '/api/one-offs', oneOff());
    expect(after.session!.items!.map((i) => i.key)).toEqual(before.session!.items!.map((i) => i.key));
    expect(after.session!.leftCents).toBe(before.session!.leftCents - 6_000);
  });
  it('takes emergency money for a one-off and refuses more than there is', async () => {
    expect((await s.ok('POST', '/api/one-offs', oneOff({ source: 'emergency' }))).accounts[0]!.balanceCents).toBe(54_000);
    expect((await s.send('POST', '/api/one-offs', oneOff({ source: 'emergency', amountCents: 90_000 }))).statusCode).toBe(400);
    expect((await s.send('POST', '/api/one-offs', oneOff({ paidOn: addDays(today, 1) }))).json().message).toMatch(/future/);
  });
  it('catches a bill up without recording a payment', async () => {
    const bill = find(await s.ok('POST', '/api/bills', billInput({ name: 'Old', ...due(`${addMonths(month, -3)}-05`) })), 'Old');
    const state = await s.ok('POST', `/api/bills/${bill.id}/already-paid`, { upTo: today });
    expect(find(state, 'Old').nextDue! > today).toBe(true);
    expect(s.db.prepare('SELECT count(*) AS n FROM payments').get()).toEqual({ n: 0 });
  });
  it('snoozes one reminder, and drops it once the bill is paid', async () => {
    let state = await s.ok('GET', '/api/state');
    const r = state.reminders.find((x) => x.label === 'Power')!;
    state = await s.ok('POST', '/api/snooze', { kind: r.kind, refId: r.refId, date: r.date, until: addDays(today, 3) });
    expect(state.reminders.some((x) => x.label === 'Power')).toBe(false);
  });
  it('keeps a put-off reminder quiet when the bill turns overdue, until the chosen day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-01-10T17:00:00Z') });
    try {
      s.db.prepare('UPDATE login_sessions SET expires_at = ?').run(Date.parse('2031-01-01'));
      const bill = find(await s.ok('POST', '/api/bills', billInput({ name: 'Cable', ...due('2030-01-12') })), 'Cable');
      const cable = (state: AppState) => state.reminders.find((r) => r.refId === bill.id);
      const state = await s.ok('POST', '/api/snooze', { kind: 'due', refId: bill.id, date: '2030-01-12', until: '2030-02-01' });
      expect(cable(state)).toBeUndefined();
      vi.setSystemTime(new Date('2030-01-20T17:00:00Z'));
      expect(cable(await s.ok('GET', '/api/state'))).toBeUndefined();
      vi.setSystemTime(new Date('2030-02-01T17:00:00Z'));
      expect(cable(await s.ok('GET', '/api/state'))).toMatchObject({ kind: 'overdue', date: '2030-01-12' });
    } finally { vi.useRealTimers(); }
  });
  it('skips an early session bill and is reminded later, with that month still owed next time', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2029-12-29T17:00:00Z') });
    try {
      s.db.prepare('UPDATE login_sessions SET expires_at = ?').run(Date.parse('2031-01-01'));
      s.db.prepare('DELETE FROM bills WHERE name = ?').run('Power');
      await s.ok('PUT', '/api/settings', { billDay: 1, timeZone: 'America/New_York' });
      const cable = find(await s.ok('POST', '/api/bills', billInput({ name: 'Cable', expectedCents: 9_000, ...due('2030-01-01') })), 'Cable');
      const key = `bill:${cable.id}`;
      const quiet = (state: AppState) => !state.reminders.some((r) => r.refId === cable.id);
      const start = async (m: string) => {
        await s.ok('POST', '/api/session', { month: m, payerId: me });
        await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents: 300_000 });
        return s.ok('POST', '/api/session/plan', agree({ acceptShort: true }));
      };
      expect((await start('2030-01')).reminders).toContainEqual(expect.objectContaining({ refId: cable.id, date: '2030-01-01' }));
      expect((await s.send('POST', '/api/session/skip', { key, reason: 'Cannot take payments', remindOn: '2029-12-29' })).statusCode).toBe(400);
      expect(quiet(await s.ok('POST', '/api/session/skip', { key, reason: 'Cannot take payments', remindOn: '2030-02-01' }))).toBe(true);
      expect(quiet(await s.ok('POST', '/api/session/undo', { key }))).toBe(false);
      await s.ok('POST', '/api/session/skip', { key, reason: 'Cannot take payments', remindOn: '2030-02-01' });
      let state = await s.ok('POST', '/api/session/finish', { skipRest: true });
      expect(state).toMatchObject({ completedMonths: ['2030-01'], nextSession: '2030-02' });
      expect(find(state, 'Cable').nextDue).toBe('2030-01-01');
      vi.setSystemTime(new Date('2030-01-15T17:00:00Z'));
      expect(quiet(await s.ok('GET', '/api/state'))).toBe(true);
      vi.setSystemTime(new Date('2030-02-01T17:00:00Z'));
      expect(quiet(await s.ok('GET', '/api/state'))).toBe(false);
      state = await start('2030-02');
      expect(item(state, 'Cable')).toMatchObject({ dues: ['2030-01-01', '2030-02-01'], plannedCents: 18_000 });
    } finally { vi.useRealTimers(); }
  });
});

describe('the report for a finished month', () => {
  const report = async (m = month) => (await s.send('GET', `/api/reports/${m}`)).json();
  it('lists what was planned, paid, moved and skipped, and does not change afterwards', async () => {
    await ready();
    let state = await s.ok('POST', '/api/session/plan', agree());
    expect((await s.send('GET', `/api/reports/${month}`)).statusCode).toBe(404);
    const transfer = state.session!.transfers[0]!;
    await s.ok('POST', '/api/pay', payFor(item(state, 'Power').key, 9_000, { confirmation: 'A-1' }));
    await s.ok('POST', '/api/session/skip', { key: item(state, 'Blue').key, reason: 'Next week' });
    state = await s.ok('POST', '/api/session/transfer', { accountId: transfer.accountId, done: true });
    const { livingCents, leftCents } = state.session!;
    await s.ok('POST', '/api/session/finish', { skipRest: false });
    const first = await report();
    expect(first.summary).toMatchObject({
      finishedOn: today, payer: 'Alex', planName: 'Normal', moneyInCents: 60_000, livingCents, leftCents,
      transfers: [{ accountName: 'Savings', totalCents: transfer.totalCents, done: true }],
      cards: [{ name: 'Blue', balanceCents: 30_000 }],
    });
    expect(first.summary.items.map((i: { label: string; status: string; plannedCents: number; reason: string | null }) => [i.label, i.status, i.plannedCents, i.reason]))
      .toEqual([['Power', 'paid', 8_000, null], ['Blue', 'skipped', 2_500, 'Next week']]);
    expect(first.summary.goals).toEqual([
      { label: 'Emergency', balanceCents: 50_000, goalCents: 100_000 }, { label: 'Insurance', balanceCents: 10_000 + transfer.totalCents, goalCents: 60_000 }]);
    expect(first.payments).toEqual([{ key: item(state, 'Power').key, label: 'Power', amountCents: 9_000, fromFundCents: 0, source: 'checking', savings: null, account: null, paidOn: today, paidBy: 'Alex', confirmation: 'A-1', note: null }]);
    // Paying the skipped card later, and something unexpected, are listed apart. The month itself stays as it was.
    await s.ok('POST', '/api/pay', payFor(item(state, 'Blue').key, 4_000));
    await s.ok('POST', '/api/one-offs', { id: paymentId(), label: 'Tow truck', amountCents: 6_000, source: 'emergency', paidOn: today, payerId: me, confirmation: null });
    const later = await report();
    expect(later.summary).toEqual(first.summary);
    expect(later.payments).toEqual(first.payments);
    expect(later.otherPayments.map((p: { label: string; amountCents: number }) => [p.label, p.amountCents])).toEqual([['Blue', 4_000], ['Tow truck', 6_000]]);
  });
  it('records a transfer and bills left undone when a session is finished early', async () => {
    await ready();
    await s.ok('POST', '/api/session/plan', agree());
    await s.ok('POST', '/api/session/finish', { skipRest: true });
    const { summary } = await report();
    expect(summary.items.map((i: { status: string }) => i.status)).toEqual(['skipped', 'skipped']);
    expect(summary.transfers).toMatchObject([{ done: false }]);
  });
  it('still lists the payments of a month finished before reports existed', async () => {
    await ready();
    const state = await s.ok('POST', '/api/session/plan', agree());
    await s.ok('POST', '/api/pay', payFor(item(state, 'Power').key, 9_000));
    await s.ok('POST', '/api/session/finish', { skipRest: true });
    s.db.prepare("UPDATE sessions SET progress = json_remove(progress, '$.finished')").run();
    expect(await report()).toMatchObject({ summary: null, payments: [{ label: 'Power', amountCents: 9_000 }] });
  });
  it('needs a sign-in', async () => {
    s.signOut();
    expect((await s.send('GET', `/api/reports/${month}`)).statusCode).toBe(401);
  });
});

describe('practice', () => {
  const practicing = { 'x-duewright-practice': '1' };
  it('runs a whole session and changes nothing real', async () => {
    const before = exportData(s.db).tables;
    expect((await s.send('POST', '/api/practice/start')).json().practice).toBe(true);
    const go = async (method: 'POST' | 'PUT', url: string, payload: object) => {
      const res = await s.send(method, url, payload, practicing);
      expect(res.statusCode, `${url} ${res.body}`).toBe(200);
      return res.json() as AppState;
    };
    await go('POST', '/api/session', { month, payerId: me });
    await go('PUT', '/api/session/step', { step: 'plan', checkingCents: 60_000 });
    let state = await go('POST', '/api/session/plan', agree());
    state = await go('POST', '/api/pay', payFor(item(state, 'Power').key, 8_000));
    state = await go('POST', '/api/session/finish', { skipRest: true });
    expect(state).toMatchObject({ practice: true, completedMonths: [month] });
    expect((await s.send('POST', '/api/export', { password: 'correct horse' }, practicing)).statusCode).toBe(400);
    expect((await s.ok('POST', '/api/practice/stop')).practice).toBe(false);
    expect(exportData(s.db).tables).toEqual(before);
    expect((await s.send('POST', '/api/one-offs', {}, practicing)).statusCode).not.toBe(200);
    expect((await s.send('GET', '/api/state', undefined, practicing)).statusCode).toBe(410);
  });
});

it('can start the session it offers, even when next month was finished early', async () => {
  const me = (await s.ok('GET', '/api/state')).me.id;
  const next = addMonths(monthOf(todayIn(new Date(), 'America/New_York')), 1);
  s.db.prepare("INSERT INTO sessions (id, month, status, started_by, started_at, progress) VALUES ('early', ?, 'completed', ?, '2030-01-01', '{}')").run(next, me);
  const { nextSession } = await s.ok('GET', '/api/state');
  expect(nextSession).toBe(addMonths(next, 1));
  expect((await s.send('POST', '/api/session', { month: addMonths(nextSession, 1), payerId: me })).statusCode).toBe(400);
  expect((await s.ok('POST', '/api/session', { month: nextSession, payerId: me })).session?.month).toBe(nextSession);
});

describe('sample data', () => {
  it('only goes into an empty app, and one step removes all of it', async () => {
    expect((await s.send('POST', '/api/sample')).statusCode).toBe(400);
    const empty = testServer();
    await empty.setup();
    const { audit_log: _, ...before } = exportData(empty.db).tables;
    const state = await empty.ok('POST', '/api/sample');
    expect(state.settings.sampleData).toBe(true);
    expect(state.bills.every((b) => b.name.startsWith('Sample'))).toBe(true);
    for (const a of state.accounts) expect(state.funds.filter((f) => f.accountId === a.id).reduce((n, f) => n + f.balanceCents, 0)).toBe(a.balanceCents);
    await empty.ok('POST', '/api/sample/remove');
    const { audit_log: __, ...after } = exportData(empty.db).tables;
    expect(after).toEqual(before);
    await empty.close();
  });
});

describe('bills that are still owed', () => {
  const pause = (name: string, until: string, state: AppState) =>
    s.ok('POST', '/api/not-paying', { billIds: [find(state, name).id], cardIds: [], choice: { mode: 'paused', until } });
  it('keeps a bill whose pause has ended, or ends before it is due', async () => {
    await s.ok('POST', '/api/bills', billInput({ name: 'Ended', expectedCents: 4_000, ...due(today) }));
    let state = await s.ok('POST', '/api/bills', billInput({ name: 'Ends soon', expectedCents: 3_000, ...due(addDays(today, 3)) }));
    await pause('Ended', addDays(today, -5), state);
    state = await pause('Ends soon', addDays(today, 1), state);
    await ready();
    state = await s.ok('POST', '/api/session/plan', agree());
    expect(['Ended', 'Ends soon'].map((n) => item(state, n).status)).toEqual(['pending', 'pending']);
    expect(item(state, 'Blue').suggestedCents).toBe(2_500 + state.session!.leftCents);
    expect((await s.send('POST', '/api/session/finish', { skipRest: false })).json().message).toMatch(/Ended/);
  });
  it('still drops a bill or card that is paused during the session', async () => {
    await ready();
    let state = await s.ok('POST', '/api/session/plan', agree());
    state = await s.ok('POST', '/api/not-paying', { billIds: [find(state, 'Power').id], cardIds: [state.cards[0]!.id], choice: { mode: 'paused', until: addDays(today, 70) } });
    expect(['Power', 'Blue'].map((n) => item(state, n).status)).toEqual(['notPaying', 'notPaying']);
  });
  it('gives a card whose pause has ended its extra money again', async () => {
    let state = await s.ok('GET', '/api/state');
    await s.ok('POST', '/api/not-paying', { billIds: [], cardIds: [state.cards[0]!.id], choice: { mode: 'paused', until: addDays(today, -5) } });
    await ready();
    state = await s.ok('POST', '/api/session/plan', agree());
    expect(item(state, 'Blue')).toMatchObject({ status: 'pending', suggestedCents: 2_500 + state.session!.leftCents });
  });

  /** $100 in checking: Power $80 is covered, Rent has $20 of $90, and Blue's $25 minimum has nothing. */
  const shortMonth = async () => {
    await s.ok('POST', '/api/bills', billInput({ name: 'Rent', priority: 'required', expectedCents: 9_000, ...due(today) }));
    await ready(10_000);
    return s.ok('POST', '/api/session/plan', agree({ acceptShort: true }));
  };
  it('offers a card its minimum but nothing extra while a skipped bill is still owed', async () => {
    let state = await shortMonth();
    // Power turns out to cost $20, which frees $60.
    state = await s.ok('POST', '/api/pay', payFor(item(state, 'Power').key, 2_000));
    state = await s.ok('POST', '/api/session/skip', { key: item(state, 'Rent').key, reason: 'No money' });
    expect(state.session).toMatchObject({ leftCents: 6_000, heldBackCents: 7_000 });
    expect(item(state, 'Blue').suggestedCents).toBe(2_500);
    state = await s.ok('POST', '/api/session/undo', { key: item(state, 'Rent').key });
    state = await s.ok('POST', '/api/not-paying', { billIds: [find(state, 'Rent').id], cardIds: [], choice: { mode: 'none' } });
    expect(state.session!.heldBackCents).toBe(0);
    expect(item(state, 'Blue').suggestedCents).toBe(8_000);
  });
  it('keeps the rest of a part payment owed on the same date', async () => {
    let state = await shortMonth();
    const rent = item(state, 'Rent').key;
    state = await s.ok('POST', '/api/pay', payFor(rent, 3_000, { restOwed: true }));
    expect(find(state, 'Rent')).toMatchObject({ nextDue: today, partPaidCents: 3_000 });
    expect(item(state, 'Rent')).toMatchObject({ status: 'part', paidCents: 3_000 });
    expect(state.reminders).toContainEqual(expect.objectContaining({ label: 'Rent', kind: 'due' }));
    // The rest can be paid in the same session, in as many parts as it takes.
    state = await s.ok('POST', '/api/pay', payFor(rent, 1_000, { restOwed: true }));
    expect(find(state, 'Rent').partPaidCents).toBe(4_000);
    state = await s.ok('POST', '/api/pay', payFor(rent, 5_000));
    expect(find(state, 'Rent')).toMatchObject({ nextDue: addMonths(month, 1) + find(state, 'Rent').nextDue!.slice(7), partPaidCents: 0 });
    expect(item(state, 'Rent')).toMatchObject({ status: 'paid', paidCents: 9_000 });
    // Taking it back undoes every part.
    state = await s.ok('POST', '/api/session/undo', { key: rent });
    expect(find(state, 'Rent')).toMatchObject({ nextDue: today, partPaidCents: 0 });
    expect(item(state, 'Rent').status).toBe('pending');
    expect(s.db.prepare('SELECT count(*) AS n FROM payments').get()).toEqual({ n: 0 });
  });
  it('asks for the rest at the next session, on top of the new month', async () => {
    let state = await shortMonth();
    state = await s.ok('POST', '/api/pay', payFor(item(state, 'Rent').key, 3_000, { restOwed: true }));
    expect(state.session!.heldBackCents).toBeGreaterThan(0);
    await s.ok('POST', '/api/session/finish', { skipRest: true });
    await s.ok('POST', '/api/session', { month: addMonths(month, 1), payerId: me });
    await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents: 100_000 });
    state = await s.ok('POST', '/api/session/plan', agree());
    expect(item(state, 'Rent')).toMatchObject({ plannedCents: 15_000, dues: [today, expect.any(String)] });
  });
  it('takes a part payment from its savings first, and puts it back when undone', async () => {
    const start = await s.ok('GET', '/api/state');
    const key = `bill:${find(start, 'Insurance').id}`;
    let state = await s.ok('POST', '/api/pay', payFor(key, 15_000, { restOwed: true }));
    expect(find(state, 'Insurance').partPaidCents).toBe(15_000);
    expect(state.funds.find((f) => f.kind === 'bill')!.balanceCents).toBe(0);
    // Saving ahead now only aims for the $450 that is left.
    await ready();
    state = await s.ok('POST', '/api/session/plan', agree());
    expect(state.session!.transfers[0]!.totalCents).toBe(9_000);
  });
  it('forgets a part payment when the bill gets a new due date', async () => {
    let state = await s.ok('GET', '/api/state');
    const { id } = find(state, 'Power');
    await s.ok('POST', '/api/pay', payFor(`bill:${id}`, 3_000, { restOwed: true }));
    state = await s.ok('POST', `/api/bills/${id}/already-paid`, { upTo: today });
    expect(find(state, 'Power').partPaidCents).toBe(0);
  });
  it('counts a bill paid in parts once when it looks at prices', async () => {
    const key = `bill:${find(await s.ok('GET', '/api/state'), 'Power').id}`;
    let state!: AppState;
    for (let i = 0; i < 3; i++) {
      await s.ok('POST', '/api/pay', payFor(key, 3_000, { restOwed: true }));
      state = await s.ok('POST', '/api/pay', payFor(key, 5_000));
    }
    expect(state.prices.find((p) => `bill:${p.billId}` === key)).toMatchObject({ rise: null, recentCents: 8_000 });
  });
});
