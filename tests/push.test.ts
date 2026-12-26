import { afterEach, beforeEach, expect, it } from 'vitest';
import { addDays, todayIn } from '../src/money/index.ts';
import { pushTargetFrom, sendReminders } from '../src/server/push.ts';
import { billInput, testServer } from './server.ts';

const ZONE = 'America/New_York';
const today = todayIn(new Date(), ZONE);
const target = { server: 'https://push.example/', topic: 'bills', token: 'secret' };
/** Today at an hour in winter or summer time, whichever applies. */
const at = (hour: number) => {
  const utc = new Date(`${today}T${String(hour).padStart(2, '0')}:30:00Z`);
  const shown = Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }).format(new Date(`${today}T12:00:00Z`)));
  return new Date(utc.getTime() + (12 - shown) * 3_600_000);
};
let s: ReturnType<typeof testServer>;
let messages: Array<{ url: string; auth: string | undefined; body: { topic: string; title: string; message: string } }>;
let status: number;
const post = (async (url: string, init: RequestInit) => {
  messages.push({ url, auth: (init.headers as Record<string, string>).authorization, body: JSON.parse(String(init.body)) });
  return new Response('', { status });
}) as typeof fetch;
beforeEach(async () => {
  s = testServer();
  messages = [];
  status = 200;
  await s.setup();
  await s.ok('PUT', '/api/settings', { billDay: Number(addDays(today, 15).slice(8)), timeZone: ZONE });
  await s.ok('POST', '/api/bills', billInput({ nextDue: addDays(today, 5), dueDay: Number(addDays(today, 5).slice(8)), expectedCents: 12_345 }));
});
afterEach(() => s.close());

it('sends each reminder once, by name and date, never with an amount', async () => {
  expect(await sendReminders(s.db, target, at(8), post)).toBe(0);
  expect(await sendReminders(s.db, target, at(9), post)).toBe(1);
  expect(await sendReminders(s.db, target, at(10), post)).toBe(0);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ url: 'https://push.example/', auth: 'Bearer secret', body: { topic: 'bills', title: 'Bill reminder' } });
  expect(messages[0]!.body.message).toMatch(/^Sample power: due [A-Z][a-z]{2} \d+$/);
});

it('tries again after a failure, and names only the debt for a letter or offer', async () => {
  const debt = await s.ok('POST', '/api/bills', billInput({ name: 'Sample debt', priority: 'flexible', everyMonths: null, nextDue: null, balanceCents: 90_000 }));
  await s.ok('POST', '/api/debt-items', { billId: debt.bills.find((b) => b.name === 'Sample debt')!.id, title: 'Offer to settle for $450', deadline: addDays(today, 3), notes: null });
  status = 500;
  await expect(sendReminders(s.db, target, at(9), post)).rejects.toThrow('500');
  status = 200;
  expect(await sendReminders(s.db, target, at(10), post)).toBe(2);
  expect(messages[1]!.body.message).toContain('Deadline on Sample debt: due ');
  expect(JSON.stringify(messages)).not.toMatch(/\$|450|123|900/);
});

it('stays off until both the server and topic are set', () => {
  expect(pushTargetFrom({ DUEWRIGHT_NTFY_SERVER: '', DUEWRIGHT_NTFY_TOPIC: '' })).toBeNull();
  expect(() => pushTargetFrom({ DUEWRIGHT_NTFY_TOPIC: 'bills' })).toThrow('both');
  expect(pushTargetFrom({ DUEWRIGHT_NTFY_SERVER: 'https://push.example', DUEWRIGHT_NTFY_TOPIC: 'bills' })).toEqual({ server: 'https://push.example/', topic: 'bills', token: null });
});
