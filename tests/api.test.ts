import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCK_MS, MAX_FAILURES, signIn } from '../src/server/auth.ts';
import { billInput, testServer } from './server.ts';

let s: ReturnType<typeof testServer>;
beforeEach(async () => {
  s = testServer();
  await s.setup();
});
afterEach(() => s.close());

const account = (type: string, name = type) => ({ name, type, lastFour: null, ableFeatures: false });

describe('signing in', () => {
  it('needs a sign-in for everything but the status, and only sets up once', async () => {
    s.signOut();
    for (const [method, url] of [['GET', '/api/state'], ['POST', '/api/export'], ['GET', '/api/audit'], ['POST', '/api/bills'], ['POST', '/api/restore'], ['POST', '/api/people']] as const) {
      expect((await s.send(method, url, method === 'POST' ? {} : undefined)).statusCode, url).toBe(401);
    }
    expect((await s.send('GET', '/api/status')).json()).toEqual({ needsSetup: false });
    expect((await s.send('POST', '/api/setup', { name: 'Eve', password: 'another password' })).statusCode).toBe(409);
  });
  it('stores a hash, never the password, and keeps the cookie away from scripts', async () => {
    const { password_hash } = s.db.prepare('SELECT password_hash FROM people').get() as { password_hash: string };
    expect(password_hash).toMatch(/^scrypt\$/);
    const res = await s.send('POST', '/api/login', { name: 'alex', password: 'correct horse' }, { 'x-forwarded-proto': 'https' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['set-cookie']).toHaveLength(2);
    for (const cookie of res.headers['set-cookie']!) expect(cookie).toMatch(/HttpOnly; SameSite=Strict;.*Secure/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).not.toContain('scrypt');
  });
  it('locks a name after five wrong tries, then allows it again after 15 minutes', async () => {
    const now = Date.now();
    for (let i = 0; i < MAX_FAILURES; i++) await expect(signIn(s.db, 'Alex', 'wrong', null, now)).rejects.toThrow(/do not match/);
    await expect(signIn(s.db, 'ALEX', 'correct horse', null, now + 1_000)).rejects.toThrow(/Too many/);
    await expect(signIn(s.db, 'Alex', 'correct horse', null, now + LOCK_MS + 1)).resolves.toMatchObject({ name: 'Alex' });
  });
  it('does not let guesses sent together get past the limit', async () => {
    const tries = await Promise.allSettled(Array.from({ length: 12 }, () => signIn(s.db, 'Alex', 'wrong')));
    expect(tries.filter((t) => t.status === 'rejected' && /do not match/.test(String(t.reason)))).toHaveLength(MAX_FAILURES);
  });
  it('refuses changes sent from another site', async () => {
    expect((await s.send('POST', '/api/bills', billInput(), { 'x-duewright': '' })).statusCode).toBe(403);
  });
  it('signs out for good, and changing a password ends other sign-ins', async () => {
    const res = await s.send('POST', '/api/login', { name: 'Alex', password: 'correct horse' });
    const old = String(res.headers['set-cookie']).split(';')[0]!;
    await s.ok('POST', '/api/password', { current: 'correct horse', next: 'battery staple' });
    expect((await s.app.inject({ url: '/api/state', headers: { cookie: old } })).statusCode).toBe(401);
    expect((await s.send('GET', '/api/state')).statusCode).toBe(200);
    await s.send('POST', '/api/logout');
    expect((await s.send('GET', '/api/state')).statusCode).toBe(401);
  });
  it('gives the second person equal rights', async () => {
    await s.ok('POST', '/api/people', { name: 'Sam', password: 'sam has a secret', current: 'correct horse' });
    await s.ok('POST', '/api/login', { name: 'Sam', password: 'sam has a secret' });
    expect((await s.ok('POST', '/api/bills', billInput())).me.name).toBe('Sam');
    expect((await s.send('POST', '/api/people', { name: 'sam', password: 'sam has a secret', current: 'sam has a secret' })).json().message).toMatch(/already/);
    expect((await s.send('POST', '/api/people', { name: 'Kim', password: 'short', current: 'sam has a secret' })).json().message).toMatch(/at least 10/);
  });
});

describe('bills', () => {
  it('adds, edits and lists a bill, and records who did it', async () => {
    const { bills } = await s.ok('POST', '/api/bills', billInput());
    const state = await s.ok('PUT', `/api/bills/${bills[0]!.id}`, billInput({ expectedCents: 6_050, website: 'https://example.com/pay' }));
    expect(state.bills).toHaveLength(1);
    expect(state.bills[0]).toMatchObject({ expectedCents: 6_050, website: 'https://example.com/pay', notPaying: null });
    const log = (await s.send('GET', '/api/audit')).json();
    expect(log[0]).toMatchObject({ who: 'Alex', action: 'bill_edited' });
    expect(log[0].detail).toContain('$50.00 to $60.50');
  });
  it('explains what is wrong with an entry and saves nothing', async () => {
    const wrong = [
      { nextDue: '2030-02-30', dueDay: 30 }, { nextDue: '2030-01-15', dueDay: 20 }, { nextDue: null }, { expectedCents: 10.5 }, { expectedCents: -1 },
      { name: '  ' }, { website: 'javascript:alert(1)' }, { saveAhead: true }, { everyMonths: 12, saveAhead: true, heldIn: 'nowhere' },
    ];
    for (const over of wrong) {
      const res = await s.send('POST', '/api/bills', billInput(over));
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(res.json().message).toBeTruthy();
    }
    expect((await s.ok('GET', '/api/state')).bills).toEqual([]);
  });
  it('keeps the 31st for a bill whose next due date is in February', async () => {
    const { bills } = await s.ok('POST', '/api/bills', billInput({ nextDue: '2030-02-28', dueDay: 31 }));
    expect(bills[0]).toMatchObject({ nextDue: '2030-02-28', dueDay: 31 });
  });
  it('retires a bill, moves its savings and keeps the row', async () => {
    const savings = (await s.ok('POST', '/api/accounts', account('savings'))).accounts[0]!.id;
    await s.ok('POST', '/api/funds', { kind: 'emergency', label: 'Emergency', accountId: savings, targetCents: 100_000 });
    let state = await s.ok('POST', '/api/bills', billInput({ everyMonths: 12, saveAhead: true, heldIn: savings }));
    const [emergency, portion] = [state.funds.find((f) => f.kind === 'emergency')!, state.funds.find((f) => f.kind === 'bill')!];
    await s.ok('PUT', `/api/accounts/${savings}/balance`, { realCents: 7_000, changes: { [portion.id]: 7_000 } });
    const url = `/api/bills/${state.bills[0]!.id}/retire`;
    expect((await s.send('POST', url, { endDate: '2030-01-01', moveSavingsTo: null })).json().message).toMatch(/Choose where/);
    state = await s.ok('POST', url, { endDate: '2030-01-01', moveSavingsTo: emergency.id });
    expect(state.bills[0]!.endDate).toBe('2030-01-01');
    expect(state.funds.map((f) => f.balanceCents).sort()).toEqual([0, 7_000]);
    expect(s.db.prepare('SELECT sum(amount_cents) AS n FROM fund_movements').get()).toEqual({ n: 7_000 });
  });
  it('marks several debts Not paying at once and switches one back on', async () => {
    const debt = (name: string) => billInput({ name, everyMonths: null, nextDue: null, balanceCents: 90_000, expectedCents: 0 });
    await s.ok('POST', '/api/bills', debt('Clinic'));
    let { bills } = await s.ok('POST', '/api/bills', debt('Lab'));
    const choice = { mode: 'none', reason: 'Our choice' };
    bills = (await s.ok('POST', '/api/not-paying', { billIds: bills.map((b) => b.id), cardIds: [], choice })).bills;
    expect(bills.every((b) => b.notPaying?.mode === 'none' && b.notPaying.decidedBy === 'Alex')).toBe(true);
    bills = (await s.ok('POST', '/api/resume', { billId: bills[0]!.id })).bills;
    expect(bills.map((b) => b.notPaying?.mode ?? null)).toEqual([null, 'none']);
    expect(s.db.prepare('SELECT count(*) AS n FROM not_paying').get()).toEqual({ n: 2 });
    expect((await s.send('POST', '/api/not-paying', { billIds: [bills[0]!.id], cardIds: [], choice: { mode: 'part' } })).statusCode).toBe(400);
    expect((await s.send('POST', '/api/not-paying', { billIds: [bills[0]!.id, 'missing'], cardIds: [], choice })).statusCode).toBe(404);
    expect((await s.ok('GET', '/api/state')).bills[0]!.notPaying).toBeNull();
  });
});

describe('plans', () => {
  const settings = { livingCents: 20_000, holidayCents: 0, unexpectedCents: 0, emergencyCents: 0, extraCard: { mode: 'rest' } };
  it('copies and edits plans, and changes one month without touching the plan', async () => {
    const start = await s.ok('GET', '/api/state');
    const normal = start.plans.find((p) => p.name === 'Normal')!;
    await s.ok('PUT', `/api/plans/${normal.id}`, { name: 'Normal', settings });
    await s.ok('POST', '/api/plans', { name: 'Normal copy', settings });
    const state = await s.ok('PUT', '/api/months/2030-01', { planId: normal.id, overrides: { livingCents: 15_000 } });
    expect(state.monthPlans).toEqual([{ month: '2030-01', planId: normal.id, overrides: { livingCents: 15_000 } }]);
    expect(state.plans.find((p) => p.id === normal.id)!.settings).toEqual(settings);
    expect(state.plans.map((p) => p.name)).toContain('Normal copy');
  });
  it('refuses settings that would touch bills, repeated names and bad months', async () => {
    const id = (await s.ok('GET', '/api/state')).plans[0]!.id;
    expect((await s.send('PUT', `/api/plans/${id}`, { name: 'Normal', settings: { ...settings, survival: 0 } })).statusCode).toBe(400);
    expect((await s.send('POST', '/api/plans', { name: 'december', settings })).statusCode).toBe(400);
    expect((await s.send('PUT', '/api/months/2030-13', { planId: id, overrides: {} })).statusCode).toBe(400);
  });
});

describe('savings', () => {
  it('will not save a balance until the difference is explained', async () => {
    const id = (await s.ok('POST', '/api/accounts', account('savings'))).accounts[0]!.id;
    const fund = (await s.ok('POST', '/api/funds', { kind: 'emergency', label: 'Emergency', accountId: id, targetCents: null })).funds[0]!;
    const url = `/api/accounts/${id}/balance`;
    expect((await s.send('PUT', url, { realCents: 5_000, changes: { [fund.id]: 4_000 } })).json().message).toMatch(/difference/);
    expect((await s.ok('GET', '/api/state')).funds[0]!.balanceCents).toBe(0);
    const state = await s.ok('PUT', url, { realCents: 5_000, changes: { [fund.id]: 5_000 } });
    expect([state.accounts[0]!.balanceCents, state.funds[0]!.balanceCents]).toEqual([5_000, 5_000]);
  });
  it('never holds holiday money in the big-bill savings account', async () => {
    const savings = (await s.ok('POST', '/api/accounts', account('savings'))).accounts[0]!.id;
    const vault = (await s.ok('POST', '/api/accounts', account('vault'))).accounts[1]!.id;
    const holiday = { kind: 'holiday', label: 'Holidays', targetCents: null };
    expect((await s.send('POST', '/api/funds', { ...holiday, accountId: savings })).statusCode).toBe(400);
    const { funds } = await s.ok('POST', '/api/funds', { ...holiday, accountId: vault });
    expect((await s.send('PUT', `/api/funds/${funds[0]!.id}`, { label: 'Holidays', accountId: savings, targetCents: null })).statusCode).toBe(400);
    expect((await s.send('PUT', `/api/accounts/${vault}`, account('savings', 'vault'))).statusCode).toBe(400);
  });
});
