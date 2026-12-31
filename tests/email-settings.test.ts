import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addDays, todayIn } from '../src/money/index.ts';
import { nightlyBackup } from '../src/server/backup.ts';
import { emailSettings, explain, forLog } from '../src/server/email-settings.ts';
import { mailerFor } from '../src/server/email.ts';
import type { EmailTarget, Message } from '../src/server/email.ts';
import { billInput, testServer } from './server.ts';

const SECRET = 'abcd-secret-efgh';
const entry = { password: 'correct horse', host: 'smtp.example.com', port: 587, user: 'bills@example.com', from: 'bills@example.com', to: ['a@example.com'], mailPassword: SECRET as string | null };
const onServer: EmailTarget = { host: 'mail.server.example', port: 25, user: 'old', password: 'server-secret', from: 'old@example.com', to: ['old@example.com'] };

let folder: string;
let sent: Array<{ target: EmailTarget; message: Message }>;
let answer: () => unknown;
let s: ReturnType<typeof testServer>;
let running = false;
let log: ReturnType<typeof vi.spyOn>;
const make = (server: EmailTarget | null = null) => emailSettings(folder, server, (target) => async (message) => { sent.push({ target, message }); return answer(); });
const start = async (server: EmailTarget | null = null) => {
  const email = make(server);
  s = testServer({ email });
  running = true;
  await s.setup();
  return email;
};
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'duewright-email-'));
  sent = [];
  answer = () => ({ rejected: [] });
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  if (running) await s.close();
  running = false;
  log.mockRestore();
  rmSync(folder, { recursive: true });
});
const file = () => join(folder, 'email.json');
const set = (over: Partial<typeof entry> = {}) => s.send('POST', '/api/email', { ...entry, ...over });

it('is set up in the app: a test goes out first, and only then is it on', async () => {
  const email = await start();
  expect((await s.ok('GET', '/api/state')).email).toEqual({ on: false, problem: null });
  const res = await set();
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ state: { email: { on: true, problem: null } }, email: { source: 'app', host: 'smtp.example.com', to: ['a@example.com'] } });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ target: { password: SECRET }, message: { to: ['a@example.com'], subject: 'Duewright: test message' } });
  // Read again from the file, as after a restart.
  expect(make().target()).toMatchObject({ host: 'smtp.example.com', password: SECRET });
  expect(email.target()).not.toBeNull();
});

it('keeps what worked before when the new settings fail, and says why in plain words', async () => {
  await start();
  await set();
  answer = () => { throw Object.assign(new Error(`535 no ${SECRET}`), { code: 'EAUTH', responseCode: 535, response: SECRET }); };
  const res = await set({ to: ['b@example.com'] });
  expect(res.statusCode).toBe(400);
  expect(res.json().message).toContain('use an app password');
  expect(res.body).not.toContain(SECRET);
  expect(JSON.stringify(log.mock.calls)).toContain('EAUTH 535');
  expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
  expect(make().target()).toMatchObject({ to: ['a@example.com'] });
  answer = () => ({ rejected: ['b@example.com'] });
  expect((await set({ to: ['a@example.com', 'b@example.com'] })).statusCode).toBe(400);
});

it('never lets the mail password out: not to the browser, the history, a download, a backup or practice', async () => {
  await start();
  await set();
  for (const url of ['/api/email', '/api/state', '/api/audit', '/api/export']) {
    const res = await (url === '/api/export' ? s.send('POST', url, { password: 'correct horse' }) : s.send('GET', url));
    expect(res.statusCode, url).toBe(200);
    expect(res.body, url).not.toContain(SECRET);
  }
  expect((await s.send('GET', '/api/audit')).body).toContain('smtp.example.com, to a@example.com');
  await s.ok('POST', '/api/backup', {});
  nightlyBackup(s.db, s.backupFolder, 'UTC');
  const backups = readdirSync(s.backupFolder);
  expect(backups.length).toBeGreaterThanOrEqual(2);
  for (const name of backups) expect(readFileSync(join(s.backupFolder, name)).includes(SECRET), name).toBe(false);
  expect(statSync(file()).mode & 0o777).toBe(0o600);

  const practice = { 'x-duewright-practice': '1' };
  expect((await s.send('POST', '/api/practice/start', {})).json().email).toBeNull();
  expect((await s.send('GET', '/api/email', undefined, practice)).statusCode).toBe(400);
  expect((await s.send('POST', '/api/email', entry, practice)).statusCode).toBe(400);
  expect(sent).toHaveLength(1);
});

it('needs a sign-in, and the right Duewright password to change anything', async () => {
  await start();
  const wrong = await set({ password: 'wrong' });
  expect(wrong.json().message).toContain('not your password');
  s.signOut();
  expect((await s.send('GET', '/api/email')).statusCode).toBe(401);
  expect((await set()).statusCode).toBe(401);
  expect((await s.send('POST', '/api/email/test', {})).statusCode).toBe(401);
  expect((await s.send('POST', '/api/email/switch', { password: 'correct horse', to: 'off' })).statusCode).toBe(401);
  expect(sent).toHaveLength(0);
});

it('reuses the saved mail password only for the same server and sign-in', async () => {
  await start();
  await set();
  expect((await set({ mailPassword: null, to: ['b@example.com'] })).statusCode).toBe(200);
  expect(sent[1]!.target.password).toBe(SECRET);
  for (const over of [{ host: 'smtp.elsewhere.example' }, { user: 'someone@example.com' }]) {
    expect((await set({ ...over, mailPassword: null })).json().message).toContain('Enter the app password');
  }
  expect(sent).toHaveLength(2);
});

it('only talks to named mail servers on mail ports, and only sends to plain addresses', async () => {
  await start();
  const bad = [
    { host: '127.0.0.1' }, { host: 'localhost' }, { host: '192.168.1.1' }, { host: '[::1]' }, { host: '2130706433' }, { host: 'a.example.com/x' }, { port: 22 }, { port: 25 }, { port: 8080 },
    { from: 'a@example.com\r\nBcc: b@example.com' }, { to: ['a@example.com, b@example.com'] }, { to: ['A <a@example.com>'] }, { to: [] }, { to: Array.from({ length: 6 }, (_, i) => `a${i}@example.com`) },
  ];
  for (const over of bad) expect((await set(over)).statusCode, JSON.stringify(over)).toBe(400);
  expect(sent).toHaveLength(0);
});

it('stops after ten test messages in ten minutes', async () => {
  await start();
  await set();
  for (let i = 0; i < 9; i++) expect((await s.send('POST', '/api/email/test', {})).statusCode).toBe(200);
  expect((await s.send('POST', '/api/email/test', {})).statusCode).toBe(429);
  expect(sent).toHaveLength(10);
});

it("uses the server's own settings until someone chooses in the app, also after turning it off", async () => {
  await start(onServer);
  expect((await s.send('GET', '/api/email')).json()).toMatchObject({ source: 'server', hasServerSettings: true, host: 'mail.server.example' });
  expect((await s.send('GET', '/api/email')).body).not.toContain('server-secret');
  // Its password never goes to another server.
  expect((await set({ mailPassword: null })).statusCode).toBe(400);
  await set();
  expect(make(onServer).target()).toMatchObject({ host: 'smtp.example.com' });
  await s.send('POST', '/api/email/switch', { password: 'correct horse', to: 'off' });
  expect(make(onServer).target()).toBeNull();
  expect(readFileSync(file(), 'utf8')).not.toContain(SECRET);
  const back = await s.send('POST', '/api/email/switch', { password: 'correct horse', to: 'server' });
  expect(back.json().email.source).toBe('server');
  expect(make(onServer).target()).toBe(onServer);
});

it('asks for the password before email is turned off or back to the server', async () => {
  const email = await start(onServer);
  for (const to of ['off', 'server']) {
    expect((await s.send('POST', '/api/email/switch', { to })).statusCode).toBe(400);
    expect((await s.send('POST', '/api/email/switch', { password: 'wrong wrong', to })).json().message).toContain('not your password');
  }
  expect(email.target()).toBe(onServer);
  expect(existsSync(file())).toBe(false);
});

it('turned off with nothing on the server leaves no file behind', async () => {
  await start();
  await set();
  expect((await s.send('POST', '/api/email/switch', { password: 'correct horse', to: 'off' })).json().state.email).toEqual({ on: false, problem: null });
  expect(existsSync(file())).toBe(false);
  expect((await s.send('POST', '/api/email/switch', { password: 'correct horse', to: 'server' })).statusCode).toBe(400);
});

it('stays off, without quoting the file, when the file is damaged', async () => {
  await start();
  writeFileSync(file(), `{"password":"${SECRET}`);
  expect(make(onServer).target()).toBeNull();
  expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
});

it('shows a failed reminder in the app until one gets through, and removes spaces from a Gmail app password', async () => {
  const email = await start();
  const today = todayIn(new Date(), 'UTC');
  await s.ok('PUT', '/api/settings', { billDay: Number(addDays(today, 15).slice(8)), timeZone: 'UTC' });
  await s.ok('POST', '/api/bills', billInput({ nextDue: addDays(today, 5), dueDay: Number(addDays(today, 5).slice(8)) }));
  await set({ host: 'smtp.gmail.com', mailPassword: 'abcd efgh ijkl mnop' });
  expect(sent[0]!.target.password).toBe('abcdefghijklmnop');
  const nine = new Date(`${today}T09:30:00Z`);
  answer = () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); };
  await email.remind(s.db, nine);
  expect((await s.ok('GET', '/api/state')).email!.problem).toContain('could not be reached');
  answer = () => ({ rejected: [] });
  await email.remind(s.db, nine);
  expect((await s.ok('GET', '/api/state')).email!.problem).toBeNull();
  expect(sent.at(-1)!.message.text).toContain('Sample power: due');
});

it('says who missed a reminder when the mail server refuses one address, and does not send it twice', async () => {
  const email = await start();
  const today = todayIn(new Date(), 'UTC');
  await s.ok('PUT', '/api/settings', { billDay: Number(addDays(today, 15).slice(8)), timeZone: 'UTC' });
  await s.ok('POST', '/api/bills', billInput({ nextDue: addDays(today, 5), dueDay: Number(addDays(today, 5).slice(8)) }));
  await set({ to: ['a@example.com', 'b@example.com'] });
  const nine = new Date(`${today}T09:30:00Z`);
  answer = () => ({ accepted: ['a@example.com'], rejected: ['b@example.com'] });
  const before = sent.length;
  await email.remind(s.db, nine);
  const { problem } = (await s.ok('GET', '/api/state')).email!;
  expect(problem).toContain('b@example.com did not get the last reminder');
  expect(problem).not.toContain('a@example.com');
  expect(JSON.stringify(log.mock.calls)).toContain('refused one of the addresses');
  expect(JSON.stringify(log.mock.calls)).not.toContain('b@example.com');
  await email.remind(s.db, nine);
  expect(sent).toHaveLength(before + 1);
  expect((await s.ok('GET', '/api/state')).email!.problem).toBe(problem);
});

it('explains what a real mail server and a missing one answer', async () => {
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      const line = String(chunk);
      socket.write(line.startsWith('EHLO') ? '250-test\r\n250 AUTH PLAIN\r\n' : line.startsWith('AUTH') ? '535 5.7.8 no\r\n' : '250 ok\r\n');
    });
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const target = { ...onServer, host: '127.0.0.1', port: (server.address() as AddressInfo).port };
  const message = { from: 'a@example.com', to: ['a@example.com'], subject: 'x', text: 'x' };
  const refused = await mailerFor(target)(message).catch((e: unknown) => e);
  expect(explain(refused)).toContain('did not accept the sign-in');
  expect(forLog(refused)).toMatch(/\(EAUTH 535\)$/);
  await new Promise((done) => server.close(done));
  expect(explain(await mailerFor(target)(message).catch((e: unknown) => e))).toContain('could not be reached');
  expect(explain(Object.assign(new Error("Hostname/IP does not match certificate's altnames"), { code: 'ESOCKET' }))).toContain('could not prove who it is');
});
