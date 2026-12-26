import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MAX_FAILURES, resetPassword } from '../src/server/auth.ts';
import { codeAt, stepOf } from '../src/server/two-step.ts';
import { testServer } from './server.ts';

const PASSWORD = 'correct horse';
let s: ReturnType<typeof testServer>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-01-10T12:00:00Z') });
  s = testServer();
  await s.setup();
});
afterEach(async () => { await s.close(); vi.useRealTimers(); });

const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);
const login = (code?: string, password = PASSWORD) => s.send('POST', '/api/login', { name: 'Alex', password, ...(code && { code }) });
async function turnOn() {
  const { secret, uri } = (await s.send('POST', '/api/two-step/start')).json();
  expect(uri).toContain(secret);
  const res = await s.send('POST', '/api/two-step/on', { password: PASSWORD, secret, code: codeAt(secret, stepOf(Date.now())) });
  expect(res.statusCode).toBe(200);
  return { secret: secret as string, now: () => codeAt(secret, stepOf(Date.now())), ...res.json() as { backupCodes: string[] } };
}

it('makes the codes RFC 6238 lists', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  for (const [seconds, code] of [[59, '287082'], [1_111_111_109, '081804'], [2_000_000_000, '279037']] as const) {
    expect(codeAt(secret, stepOf(seconds * 1000))).toBe(code);
  }
});

it('needs the code after the password, and takes each code only once', async () => {
  const phone = await turnOn();
  s.signOut();
  const asked = await login();
  expect(asked.json()).toEqual({ needsCode: true });
  expect(asked.headers['set-cookie']).toBeUndefined();
  // The code used to turn it on is spent.
  expect((await login(phone.now())).statusCode).toBe(401);
  later(1);
  const code = phone.now();
  expect((await login(code)).statusCode).toBe(200);
  expect((await s.send('GET', '/api/state')).json().twoStep).toEqual({ backupCodesLeft: 8 });
  expect((await login(code)).statusCode).toBe(401);
  // A wrong password gives nothing away about the second step.
  expect((await login(undefined, 'wrong password')).json().message).toContain('do not match');
});

it('takes each backup code once, however it is typed', async () => {
  const { backupCodes } = await turnOn();
  expect(new Set(backupCodes).size).toBe(8);
  expect((await login(backupCodes[0]!.toLowerCase().replace('-', ' '))).statusCode).toBe(200);
  expect((await login(backupCodes[0])).statusCode).toBe(401);
  expect((await s.send('GET', '/api/state')).json().twoStep.backupCodesLeft).toBe(7);
});

it('locks after wrong codes, even when the password is given again in between', async () => {
  const phone = await turnOn();
  later(1);
  for (let i = 0; i < MAX_FAILURES; i++) {
    expect((await login('000 000')).statusCode).toBe(401);
    if (i < MAX_FAILURES - 1) expect((await login()).json()).toEqual({ needsCode: true });
  }
  expect((await login(phone.now())).statusCode).toBe(429);
  later(16);
  expect((await login(phone.now())).statusCode).toBe(200);
});

it('is not turned on by a wrong code, and signs out other devices when it is', async () => {
  const { secret } = (await s.send('POST', '/api/two-step/start')).json();
  const wrong = codeAt(secret, stepOf(Date.now()) + 50);
  expect((await s.send('POST', '/api/two-step/on', { password: PASSWORD, secret, code: wrong })).statusCode).toBe(400);
  expect((await s.send('POST', '/api/two-step/on', { password: 'wrong', secret, code: codeAt(secret, stepOf(Date.now())) })).statusCode).toBe(400);
  expect((await s.send('GET', '/api/state')).json().twoStep).toBeNull();
  const other = await s.app.inject({ method: 'POST', url: '/api/login', headers: { 'x-duewright': '1' }, payload: { name: 'Alex', password: PASSWORD } });
  const cookie = String(other.headers['set-cookie']).split(';')[0]!;
  await turnOn();
  expect((await s.app.inject({ url: '/api/state', headers: { cookie } })).statusCode).toBe(401);
  expect((await s.send('GET', '/api/state')).statusCode).toBe(200);
});

it('needs the password and a code to turn it off, and says no without signing out', async () => {
  const phone = await turnOn();
  later(1);
  expect((await s.send('POST', '/api/two-step/off', { password: 'wrong', code: phone.now() })).statusCode).toBe(400);
  expect((await s.send('POST', '/api/two-step/off', { password: PASSWORD, code: '000000' })).statusCode).toBe(400);
  expect((await s.send('POST', '/api/two-step/on', { password: PASSWORD, secret: phone.secret, code: phone.now() })).statusCode).toBe(409);
  expect((await s.ok('POST', '/api/two-step/off', { password: PASSWORD, code: phone.now() })).twoStep).toBeNull();
  expect(s.db.prepare('SELECT count(*) AS n FROM backup_codes').get()).toEqual({ n: 0 });
  const log = (await s.send('GET', '/api/audit')).body;
  expect(log).toContain('Turned on two-factor');
  expect(log).toContain('Turned off two-factor');
  expect(log).not.toContain(phone.secret);
});

it('changing the password keeps it on, and a wrong current password does not sign anyone out', async () => {
  await turnOn();
  const wrong = await s.send('POST', '/api/password', { current: 'wrong password', next: 'battery staple' });
  expect([wrong.statusCode, wrong.json().message]).toEqual([400, 'That is not your password']);
  expect((await s.ok('POST', '/api/password', { current: PASSWORD, next: 'battery staple' })).twoStep).not.toBeNull();
  expect((await login(undefined, 'battery staple')).json()).toEqual({ needsCode: true });
});

it('is turned off by a password reset on the server, for someone who lost their phone', async () => {
  await turnOn();
  const { password, hadTwoStep } = await resetPassword(s.db, 'Alex');
  expect(hadTwoStep).toBe(true);
  expect((await login(undefined, password)).json().twoStep).toBeNull();
});
