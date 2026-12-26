import { createHash, randomBytes } from 'node:crypto';
import { activeCardDue, activeDue, addDays, addMonths, cardDueFrom, dateInMonth, dueAfter, monthOf, sessionAfter, sessionDay } from '../money/index.ts';
import type { ISODate } from '../money/index.ts';
import type { Db } from './db.ts';
import { getSetting, setSetting } from './store.ts';
import type { AppState } from './store.ts';

const MONTHS_AHEAD = 12;
type CalendarEvent = { id: string; date: ISODate; title: string };

/** Due dates from what is owed now to a year ahead. Names and dates only, never an amount: this text is copied to phones and calendar services. */
export function calendarEvents(s: Pick<AppState, 'today' | 'bills' | 'cards' | 'tasks' | 'debtItems' | 'nextSession'> & { settings: Pick<AppState['settings'], 'schedule'> }): CalendarEvent[] {
  const last = dateInMonth(addMonths(monthOf(s.today), MONTHS_AHEAD), 31);
  const events: CalendarEvent[] = [];
  const repeat = (id: string, title: string, first: ISODate | null, next: (due: ISODate) => ISODate | null, end = last) => {
    for (let due = first; due !== null && due <= end && due <= last; due = next(due)) events.push({ id: `${id}-${due}`, date: due, title });
  };
  for (const b of s.bills) repeat(`bill-${b.id}`, `${b.name} due${b.autopay ? ' (autopay)' : ''}`, activeDue(b), (due) => dueAfter(b, due), b.endDate ?? last);
  for (const c of s.cards) if (c.endDate === null) repeat(`card-${c.id}`, `${c.name} due`, activeCardDue(c), (due) => cardDueFrom(c.dueDay!, addDays(due, 1)));
  for (const t of s.tasks) repeat(`task-${t.id}`, t.name, t.nextDue, (due) => dueAfter(t, due));
  for (const d of s.debtItems) {
    const debt = s.bills.find((b) => b.id === d.billId);
    if (!d.done && debt) events.push({ id: `deadline-${d.id}`, date: d.deadline, title: `Deadline on ${debt.name}` });
  }
  if (s.bills.length + s.cards.length > 0) {
    const { schedule } = s.settings;
    let key = s.nextSession;
    repeat('billday', 'Bill day', sessionDay(key, schedule), () => sessionDay(key = sessionAfter(key, schedule), schedule));
  }
  return events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

const escape = (text: string) => text.replace(/[\\;,]/g, '\\$&').replace(/\s+/g, ' ').trim();
/** The format allows 75 bytes on a line. Longer ones go on after a line break and a space, never in the middle of a letter. */
function fold(line: string): string {
  let [result, width] = ['', 0];
  for (const letter of line) {
    const size = Buffer.byteLength(letter);
    if (width + size > 75) [result, width] = [`${result}\r\n `, 1];
    result += letter;
    width += size;
  }
  return result;
}

export function toIcs(events: CalendarEvent[], now = new Date()): string {
  const plain = (date: ISODate) => date.replaceAll('-', '');
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Duewright//Billpay//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Duewright',
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H', 'X-PUBLISHED-TTL:PT12H',
    ...events.flatMap((e) => [
      'BEGIN:VEVENT', `UID:${e.id}@duewright`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${plain(e.date)}`, `DTEND;VALUE=DATE:${plain(addDays(e.date, 1))}`,
      `SUMMARY:${escape(e.title)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ].map(fold).join('\r\n') + '\r\n';
}

const SETTING = 'calendarKeyHash';
const hashOf = (key: string) => createHash('sha256').update(key).digest('hex');
export const isCalendarOn = (db: Db) => getSetting(db, SETTING) !== undefined;
/** Makes a new secret address, which ends any earlier one. Only its hash is kept, so it can be shown just once. */
export function newCalendarKey(db: Db): string {
  const key = randomBytes(32).toString('base64url');
  setSetting(db, SETTING, hashOf(key));
  return key;
}
export const stopCalendar = (db: Db) => db.prepare('DELETE FROM settings WHERE key = ?').run(SETTING);
export const isCalendarKey = (db: Db, key: string) => getSetting(db, SETTING) === hashOf(key);
