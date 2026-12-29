import { daysBetween } from '../money/index.ts';
import type { Reminder } from '../money/index.ts';
import type { Person } from './auth.ts';
import type { Db } from './db.ts';
import { getSetting, readState, timeZoneOf } from './store.ts';
import type { AppState } from './store.ts';

/** Where to send phone reminders. Nothing is sent until a server and topic are set. */
export type PushTarget = { server: string; topic: string; token: string | null };

export function pushTargetFrom(env: Record<string, string | undefined>): PushTarget | null {
  const { DUEWRIGHT_NTFY_SERVER: server, DUEWRIGHT_NTFY_TOPIC: topic, DUEWRIGHT_NTFY_TOKEN: token } = env;
  if (!server && !topic) return null;
  if (!server || !topic) throw new Error('Set both DUEWRIGHT_NTFY_SERVER and DUEWRIGHT_NTFY_TOPIC, or neither');
  return { server: new URL(server).href, topic, token: token || null };
}

/** Reminders go out from this hour, household time. */
const FROM_HOUR = 9;
const hourIn = (timeZone: string, now: Date) =>
  Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now));

/** Names the item and its date. Never an amount: this text passes through other servers and shows on a locked phone. */
function line(r: Reminder, state: AppState): string {
  const date = new Date(`${r.date}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  // What someone typed about a letter or offer may hold an amount, so only the debt is named.
  const debt = r.kind === 'debtItem' && state.bills.find((b) => b.id === state.debtItems.find((d) => d.id === r.refId)?.billId);
  const name = debt ? `Deadline on ${debt.name}` : r.label;
  if (r.kind === 'checkup' || r.kind === 'review') return name;
  const left = daysBetween(state.today, r.date);
  return `${name}: ${left < 0 ? 'was due' : 'due'} ${left === 0 ? 'today' : date}`;
}

/**
 * Hands over every reminder that has not gone out yet, as one message, and remembers them once it is sent.
 * Each way of sending keeps its own list, so a phone message never stands in for an email. Returns how many it held.
 */
export async function sendNew(db: Db, table: 'pushes_sent' | 'emails_sent', now: Date, send: (title: string, lines: string[]) => Promise<unknown>): Promise<number> {
  const person = db.prepare('SELECT id, name FROM people ORDER BY rowid').get() as Person | undefined;
  if (!person || getSetting(db, 'sampleData') !== undefined || hourIn(timeZoneOf(db), now) < FROM_HOUR) return 0;
  const state = readState(db, person, { version: '', lastBackup: null, backupLate: false, update: null, selfUpdate: null, email: null, practice: false });
  const sent = db.prepare(`SELECT 1 FROM ${table} WHERE kind = ? AND ref_id = ? AND date = ? AND lead_days = ?`);
  const key = (r: Reminder) => [r.kind, r.refId, r.date, r.leadDays ?? -1] as const;
  const fresh = state.reminders.filter((r) => !sent.get(...key(r)));
  if (fresh.length === 0) return 0;
  await send(fresh.length === 1 ? 'Bill reminder' : `${fresh.length} bill reminders`, fresh.map((r) => line(r, state)));
  // Only now, so a failed message is tried again at the next check.
  const add = db.prepare(`INSERT OR IGNORE INTO ${table} (kind, ref_id, date, lead_days, sent_at) VALUES (?, ?, ?, ?, ?)`);
  for (const r of fresh) add.run(...key(r), now.toISOString());
  return fresh.length;
}

export const sendReminders = (db: Db, target: PushTarget, now = new Date(), post: typeof fetch = fetch): Promise<number> =>
  sendNew(db, 'pushes_sent', now, async (title, lines) => {
    const res = await post(target.server, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(target.token && { authorization: `Bearer ${target.token}` }) },
      body: JSON.stringify({ topic: target.topic, title, message: lines.join('\n') }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`The push server answered ${res.status}`);
  });
