import { afterEach, beforeEach, expect, it } from 'vitest';
import { codeAt, stepOf, turnOn } from '../src/server/two-step.ts';
import { billInput, testServer } from './server.ts';

/** What a phone left open must not be enough for. */
const MINE = 'correct horse';
const SAM = { name: 'Sam', password: 'sam has a secret' };
let s: ReturnType<typeof testServer>;
beforeEach(async () => { s = testServer(); await s.setup(); });
afterEach(() => s.close());
const names = () => (s.db.prepare('SELECT name FROM people ORDER BY rowid').all() as Array<{ name: string }>).map((p) => p.name);

it('asks for the password before a download or a restore', async () => {
  expect((await s.send('GET', '/api/export')).statusCode).toBe(404);
  const no = await s.send('POST', '/api/export', { password: 'wrong wrong' });
  expect([no.statusCode, no.json()]).toEqual([400, { message: 'That is not your password' }]);
  expect((await s.send('POST', '/api/export', {})).statusCode).toBe(400);
  const file = (await s.send('POST', '/api/export', { password: MINE })).json();
  expect(file.format).toBe('duewright-backup');

  await s.ok('POST', '/api/bills', billInput());
  expect((await s.send('POST', '/api/restore', file)).statusCode).toBe(400);
  expect((await s.send('POST', '/api/restore', { password: 'wrong wrong', file })).statusCode).toBe(400);
  expect((await s.ok('GET', '/api/state')).bills).toHaveLength(1);
  expect((await s.send('POST', '/api/restore', { password: MINE, file })).statusCode).toBe(200);
  expect((await s.ok('POST', '/api/login', { name: 'Alex', password: MINE })).bills).toHaveLength(0);
});

it('writes a download in the history', async () => {
  await s.send('POST', '/api/export', { password: MINE });
  expect((await s.send('GET', '/api/audit')).body).toContain('Downloaded everything as a file');
});

it('asks for the password before adding a person', async () => {
  expect((await s.send('POST', '/api/people', SAM)).statusCode).toBe(400);
  expect((await s.send('POST', '/api/people', { ...SAM, current: 'wrong wrong' })).json().message).toBe('That is not your password');
  expect(names()).toEqual(['Alex']);
  expect((await s.ok('POST', '/api/people', { ...SAM, current: MINE })).people).toHaveLength(2);
});

it('turns an account off: signed out, unable to sign in, history kept, and it can be added again', async () => {
  const { people } = await s.ok('POST', '/api/people', { ...SAM, current: MINE });
  const [alex, sam] = [people[0]!, people[1]!];
  const login = async (password = SAM.password) => s.app.inject({ method: 'POST', url: '/api/login', headers: { 'x-duewright': '1' }, payload: { name: 'Sam', password } });
  const cookie = String([(await login()).headers['set-cookie']].flat()[0]).split(';')[0]!;
  const asSam = (url: string, payload?: object) => s.app.inject({ method: payload ? 'POST' : 'GET', url, headers: { 'x-duewright': '1', cookie }, ...(payload && { payload }) });
  expect((await asSam('/api/bills', billInput())).statusCode).toBe(200);
  const secret = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  turnOn(s.db, { id: sam.id, name: 'Sam' }, secret, codeAt(secret, stepOf(Date.now())));

  const off = `/api/people/${sam.id}/turn-off`;
  expect((await s.send('POST', off, { password: 'wrong wrong' })).statusCode).toBe(400);
  expect((await asSam('/api/state')).statusCode).toBe(200);
  expect((await s.send('POST', `/api/people/${alex.id}/turn-off`, { password: MINE })).json().message).toMatch(/your own account/);
  expect((await s.send('POST', '/api/people/nobody/turn-off', { password: MINE })).statusCode).toBe(404);

  const state = await s.ok('POST', off, { password: MINE });
  expect(state.people).toMatchObject([{ name: 'Alex', canSignIn: true }, { name: 'Sam', canSignIn: false }]);
  expect(state.bills).toHaveLength(1);
  expect((await asSam('/api/state')).statusCode).toBe(401);
  expect((await login()).statusCode).toBe(401);
  expect((await s.send('GET', '/api/audit')).body).toContain('Turned off the account of Sam');
  expect((await s.send('POST', off, { password: MINE })).statusCode).toBe(404);

  await s.ok('POST', '/api/people', { ...SAM, password: 'a new secret here', current: MINE });
  expect((await login()).statusCode).toBe(401);
  // Their old second step is gone, so they are not asked for a code they may not have.
  expect((await login('a new secret here')).json().me.id).toBe(sam.id);
});

it('never leaves nobody with an account, and lets nothing half done go through', async () => {
  const { people } = await s.ok('POST', '/api/people', { ...SAM, current: MINE });
  const cookieFor = async (name: string, password: string) => String([(await s.app.inject({ method: 'POST', url: '/api/login', headers: { 'x-duewright': '1' }, payload: { name, password } })).headers['set-cookie']].flat()[0]).split(';')[0]!;
  const [alex, sam] = [await cookieFor('Alex', MINE), await cookieFor('Sam', SAM.password)];
  const post = (cookie: string, url: string, payload: object) => s.app.inject({ method: 'POST', url, headers: { 'x-duewright': '1', cookie }, payload });
  // At the same moment, each turns the other off, and Sam changes the password and adds someone.
  await Promise.all([
    post(alex, `/api/people/${people[1]!.id}/turn-off`, { password: MINE }),
    post(sam, `/api/people/${people[0]!.id}/turn-off`, { password: SAM.password }),
    post(sam, '/api/password', { current: SAM.password, next: 'yet another secret' }),
    post(sam, '/api/people', { name: 'Kim', password: 'kim has a secret', current: SAM.password }),
  ]);
  // Whoever was first stays. The other can be neither the last one to turn someone off, nor get back in with a new password.
  expect(s.db.prepare("SELECT name FROM people WHERE password_hash IS NOT NULL AND name IN ('Alex', 'Sam')").all()).toHaveLength(1);
  expect((await s.app.inject('/api/status')).json()).toEqual({ needsSetup: false });
});
