import { afterEach, beforeEach, expect, it } from 'vitest';
import { toIcs } from '../src/server/calendar.ts';
import { billInput, testServer } from './server.ts';

let s: ReturnType<typeof testServer>;
beforeEach(async () => { s = testServer(); await s.setup(); });
afterEach(() => s.close());
const turnOn = async () => (await s.send('POST', '/api/calendar', { on: true })).json() as { key: string; state: { settings: { calendarOn: boolean } } };

it('is off until someone turns it on, and only the newest address works', async () => {
  expect((await s.send('GET', '/calendar/anything.ics')).statusCode).toBe(404);
  const { key, state } = await turnOn();
  expect(state.settings.calendarOn).toBe(true);
  // The database and its backups never hold the address itself.
  expect(JSON.stringify(s.db.prepare('SELECT * FROM settings').all())).not.toContain(key);
  expect((await s.send('GET', '/api/audit')).body).not.toContain(key);
  s.signOut();
  const file = await s.send('GET', `/calendar/${key}.ics`);
  expect(file.statusCode).toBe(200);
  expect(file.headers).toMatchObject({ 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, no-store' });
  expect((await s.send('GET', '/api/calendar.ics')).statusCode).toBe(401);
  await s.send('POST', '/api/login', { name: 'Alex', password: 'correct horse' });
  const next = await turnOn();
  expect((await s.send('GET', `/calendar/${key}.ics`)).statusCode).toBe(404);
  await s.send('POST', '/api/calendar', { on: false });
  expect((await s.send('GET', `/calendar/${next.key}.ics`)).statusCode).toBe(404);
});

it('lists a year of due dates with no amounts, and leaves out what is not being paid', async () => {
  const { today } = await s.ok('GET', '/api/state');
  // The next January 31, so February is always inside the year the calendar covers, also in January.
  const first = `${Number(today.slice(0, 4)) + (today.slice(5, 7) === '01' ? 0 : 1)}-01-31`;
  await s.ok('POST', '/api/bills', billInput({ name: 'Sample power', nextDue: first, dueDay: 31, expectedCents: 98_765, autopay: true }));
  const state = await s.ok('POST', '/api/bills', billInput({ name: 'Old clinic', nextDue: first, dueDay: 31 }));
  await s.ok('POST', '/api/not-paying', { billIds: [state.bills.find((b) => b.name === 'Old clinic')!.id], cardIds: [], choice: { mode: 'none' } });
  await s.ok('POST', '/api/tasks', { name: 'Rebate form', notes: null, nextDue: first, dueDay: 31, everyMonths: 12, leadDays: 30 });
  const { payload, headers } = await s.send('GET', '/api/calendar.ics');
  expect(headers['content-disposition']).toContain('.ics');
  expect(payload).toContain(`DTSTART;VALUE=DATE:${first.replaceAll('-', '')}`);
  // A bill due on the 31st falls on the last day of February.
  expect(payload).toMatch(/DTSTART;VALUE=DATE:\d{4}022[89]\r\nDTEND;VALUE=DATE:\d{4}0(301|229)\r\nSUMMARY:Sample power/);
  expect(payload).toContain('SUMMARY:Sample power due (autopay)');
  expect(payload).toContain('SUMMARY:Rebate form');
  expect(payload).toContain('SUMMARY:Bill day');
  // The random ids are left out of this check, because one can contain these digits by chance.
  expect(payload.replace(/^UID:.*$/gm, '')).not.toMatch(/Old clinic|987|\$/);
  await s.ok('POST', '/api/practice/start', {});
  expect((await s.send('POST', '/api/calendar', { on: true }, { 'x-duewright-practice': '1' })).statusCode).toBe(400);
});

it('writes names safely, and folds long lines without breaking a letter', () => {
  const text = toIcs([{ id: 'x', date: '2030-12-31', title: `Smith, Jones; Co\\\nBEGIN:VEVENT ${'é'.repeat(60)}` }], new Date('2030-01-01T00:00:00Z'));
  expect(text).toContain('SUMMARY:Smith\\, Jones\\; Co\\\\ BEGIN:VEVENT');
  expect(text).toContain('DTEND;VALUE=DATE:20310101');
  expect(text.match(/^BEGIN:VEVENT/gm)).toHaveLength(1);
  for (const line of text.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  expect(text.replaceAll('\r\n ', '')).toContain('é'.repeat(60));
});
