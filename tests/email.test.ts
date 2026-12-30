import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { addDays, todayIn } from '../src/money/index.ts';
import { emailReminders, emailTargetFrom, mailerFor, senderOf } from '../src/server/email.ts';
import { sendReminders } from '../src/server/push.ts';
import { billInput, testServer } from './server.ts';

const today = todayIn(new Date(), 'UTC');
const nine = new Date(`${today}T09:30:00Z`);
const settings = { DUEWRIGHT_EMAIL_HOST: 'mail.example', DUEWRIGHT_EMAIL_FROM: 'bills@example.com', DUEWRIGHT_EMAIL_TO: 'a@example.com, b@example.com' };
let s: ReturnType<typeof testServer>;
beforeEach(async () => {
  s = testServer();
  await s.setup();
  await s.ok('PUT', '/api/settings', { billDay: Number(addDays(today, 15).slice(8)), timeZone: 'UTC' });
  await s.ok('POST', '/api/bills', billInput({ nextDue: addDays(today, 5), dueDay: Number(addDays(today, 5).slice(8)), expectedCents: 12_345 }));
});
afterEach(() => s.close());

it('emails each reminder once, never with an amount, and tries again after a failure', async () => {
  const target = emailTargetFrom(settings)!;
  const sent: Array<{ to: string[]; subject: string; text: string }> = [];
  await expect(emailReminders(s.db, target, nine, async () => { throw new Error('No route'); })).rejects.toThrow('No route');
  const send = async (m: typeof sent[number]) => { sent.push(m); };
  expect(await emailReminders(s.db, target, nine, send)).toBe(1);
  expect(await emailReminders(s.db, target, nine, send)).toBe(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: ['a@example.com', 'b@example.com'], subject: 'Duewright: bill reminder' });
  expect(sent[0]!.text).toMatch(/^Sample power: due [A-Z][a-z]{2} \d+\n/);
  expect(sent[0]!.text).not.toMatch(/\$|123/);
  // A phone message is still sent: each way keeps its own list.
  const push = { server: 'https://push.example/', topic: 'bills', token: null };
  expect(await sendReminders(s.db, push, nine, (async () => new Response('')) as typeof fetch)).toBe(1);
});

it('really speaks to a mail server on the same machine', async () => {
  const heard: string[] = [];
  const server = createServer((socket) => {
    let inBody = false;
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      for (const line of String(chunk).split('\r\n').filter(Boolean)) {
        heard.push(line);
        if (inBody && line !== '.') continue;
        if (line === 'DATA') { inBody = true; socket.write('354 go\r\n'); }
        else if (line === 'QUIT') socket.end('221 bye\r\n');
        else { inBody = false; socket.write('250 ok\r\n'); }
      }
    });
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const target = emailTargetFrom({ ...settings, DUEWRIGHT_EMAIL_HOST: '127.0.0.1', DUEWRIGHT_EMAIL_PORT: String((server.address() as AddressInfo).port) })!;
  expect(await emailReminders(s.db, target, nine, mailerFor(target))).toBe(1);
  server.close();
  expect(heard).toContain('RCPT TO:<b@example.com>');
  expect(heard.find((l) => l.startsWith('Sample power: due '))).toBeDefined();
  // What a spam filter sees: who it is from, a real name in the greeting, and that a program sent it.
  expect(heard[0]).toBe('EHLO example.com');
  expect(heard).toContain('From: Duewright <bills@example.com>');
  expect(heard).toContain('MAIL FROM:<bills@example.com>');
  expect(heard).toContain('Auto-Submitted: auto-generated');
  expect(heard.join('\n')).toContain('email reminders are on in Duewright');
});

it('leaves a sender name from the server settings alone, and greets with a domain or not at all', () => {
  expect(senderOf('Our bills <bills@example.com>')).toEqual({ from: 'Our bills <bills@example.com>', domain: 'example.com' });
  expect(senderOf('bills@example.com')).toEqual({ from: { name: 'Duewright', address: 'bills@example.com' }, domain: 'example.com' });
  expect(senderOf('bills@bücher.example').domain).toBe('xn--bcher-kva.example');
  expect(senderOf('bills@localhost').domain).toBeNull();
});

it('stays off until it is set up, and refuses half a setup', () => {
  expect(emailTargetFrom({ DUEWRIGHT_EMAIL_HOST: '', DUEWRIGHT_EMAIL_FROM: '', DUEWRIGHT_EMAIL_TO: '', DUEWRIGHT_EMAIL_PORT: '587' })).toBeNull();
  expect(() => emailTargetFrom({ DUEWRIGHT_EMAIL_HOST: 'mail.example' })).toThrow('or none of them');
  expect(() => emailTargetFrom({ ...settings, DUEWRIGHT_EMAIL_USER: 'me' })).toThrow('or neither');
  expect(() => emailTargetFrom({ ...settings, DUEWRIGHT_EMAIL_PORT: 'mail' })).toThrow('port number');
  expect(emailTargetFrom(settings)).toMatchObject({ port: 587, user: null, to: ['a@example.com', 'b@example.com'] });
});
