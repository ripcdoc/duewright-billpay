import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCK_MS, MAX_FAILURES, MAX_FAILURES_ANYWHERE, signIn } from '../src/server/auth.ts';
import { testServer } from './server.ts';

let s: ReturnType<typeof testServer>;
beforeEach(async () => { s = testServer(); await s.setup(); });
afterEach(() => s.close());

const RIGHT = 'correct horse';
const login = (password: string, headers: Record<string, string> = {}, name = 'Alex') =>
  s.app.inject({ method: 'POST', url: '/api/login', headers: { 'x-duewright': '1', ...headers }, payload: { name, password } });
const from = (address: string) => ({ 'x-forwarded-for': address });
const deviceOf = (res: { headers: Record<string, unknown> }) => [res.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]!).find((c) => c.startsWith('duewright-device='))!;
const history = async () => ((await s.send('GET', '/api/audit')).json() as Array<{ action: string; who: string | null; detail: string }>).filter((e) => e.action === 'sign_in_failed');

describe('wrong passwords from a stranger', () => {
  it('stop the stranger, not someone at another address', async () => {
    for (let i = 0; i < MAX_FAILURES; i++) expect((await login('wrong wrong', from('203.0.113.5'))).statusCode).toBe(401);
    expect((await login(RIGHT, from('203.0.113.5'))).statusCode).toBe(429);
    expect((await login(RIGHT, from('198.51.100.7'))).statusCode).toBe(200);
  });
  it('are counted by the address the web server saw, not one the stranger typed', async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await login('wrong wrong', from(`10.0.0.${i}, 203.0.113.5`));
    expect((await login(RIGHT, from('10.9.9.9, 203.0.113.5'))).statusCode).toBe(429);
  });
  it('never stop a device that has signed in before, from any number of addresses', async () => {
    const device = deviceOf(await login(RIGHT));
    for (let i = 0; i < MAX_FAILURES_ANYWHERE; i++) await expect(signIn(s.db, 'Alex', 'wrong wrong', null, Date.now(), { address: `203.0.113.${i}`, device: null })).rejects.toThrow(/do not match/);
    // Guessing from many places is limited too.
    expect((await login(RIGHT, from('198.51.100.7'))).statusCode).toBe(429);
    expect((await login(RIGHT, { ...from('198.51.100.7'), cookie: device })).statusCode).toBe(200);
    await expect(signIn(s.db, 'Alex', RIGHT, null, Date.now() + LOCK_MS + 1)).resolves.toMatchObject({ name: 'Alex' });
    // Checking a password is slow on purpose, and this does it more than 20 times in a row.
  }, 30_000);
  it('leave room for a known device when many tries come at once', async () => {
    const device = deviceOf(await login(RIGHT));
    const codes = (await Promise.all(Array.from({ length: 80 }, (_, i) => login('wrong wrong', from(`203.0.113.${i}`), `Name ${i}`)))).map((r) => r.statusCode);
    // 60 a minute, less the setup and the sign-in above.
    expect(codes.filter((c) => c === 401)).toHaveLength(58);
    expect((await login(RIGHT, from('198.51.100.7'))).statusCode).toBe(429);
    expect((await login(RIGHT, { cookie: device })).statusCode).toBe(200);
    // Checking 58 passwords is slow on purpose. With one processor it takes longer than the usual 5 seconds.
  }, 30_000);
  it('do not stop someone who is signed in from changing their password', async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await login('wrong wrong');
    expect((await s.send('POST', '/api/password', { current: RIGHT, next: 'another password' })).statusCode).toBe(200);
  });
});

it('a known device still gets only a few wrong tries, and a made-up one is not known', async () => {
  const device = deviceOf(await login(RIGHT));
  const fake = `${device.slice(0, -3)}aaa`;
  for (let i = 0; i < MAX_FAILURES; i++) expect((await login('wrong wrong', { cookie: fake })).statusCode).toBe(401);
  expect((await login(RIGHT, { cookie: fake })).statusCode).toBe(429);
  for (let i = 0; i < MAX_FAILURES; i++) expect((await login('wrong wrong', { cookie: device })).statusCode).toBe(401);
  expect((await login(RIGHT, { cookie: device })).statusCode).toBe(429);
});

it('one person\'s device is not known for someone else', async () => {
  const device = deviceOf(await login(RIGHT));
  await s.ok('POST', '/api/people', { name: 'Sam', password: 'battery staple', current: RIGHT });
  for (let i = 0; i < MAX_FAILURES; i++) await login('wrong wrong', { cookie: device }, 'Sam');
  expect((await login('battery staple', {}, 'Sam')).statusCode).toBe(429);
});

it('shows failed sign-ins in the history, adding up tries close together', async () => {
  for (let i = 0; i < 3; i++) await login('wrong wrong', from('203.0.113.5'));
  await login('wrong wrong', from('203.0.113.9'), 'my secret password');
  const entries = await history();
  expect(entries.map((e) => e.detail).sort()).toEqual([
    '1 failed sign-in with a name nobody here has. The last came from 203.0.113.9', '3 failed sign-ins as Alex. The last came from 203.0.113.5']);
  // What was typed as a name could be a password.
  expect(JSON.stringify(entries)).not.toContain('secret');
});
