import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server/app.ts';
import type { AppOptions } from '../src/server/app.ts';
import { openDatabase } from '../src/server/db.ts';
import type { AppState, BillInput } from '../src/server/store.ts';

/** A running app on a throwaway database. */
export function testServer(options: Partial<AppOptions> = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'duewright-'));
  const backupFolder = join(folder, 'backups');
  const db = openDatabase(join(folder, 'duewright.db'));
  const app = buildApp(db, { backupFolder, version: 'test', ...options });
  let cookie = '';
  const send = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method, url, headers: { 'x-duewright': '1', cookie, ...headers }, ...(payload && { payload }) });
    const set = res.headers['set-cookie'];
    // Only the sign-in itself, so tests decide for themselves when a device counts as known.
    if (set) cookie = [set].flat()[0]!.split(';')[0]!;
    return res;
  };
  return {
    db, app, folder, backupFolder, send,
    /** Sends a change that must work, and returns the new state. */
    ok: async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object): Promise<AppState> => {
      const res = await send(method, url, payload);
      if (res.statusCode !== 200) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
      return res.json();
    },
    setup: () => send('POST', '/api/setup', { name: 'Alex', password: 'correct horse' }),
    signOut: () => { cookie = ''; },
    close: async () => {
      await app.close();
      db.close();
      rmSync(folder, { recursive: true });
    },
  };
}

export const billInput = (over: Partial<BillInput> = {}): BillInput => ({
  name: 'Sample power', category: null, website: null, phone: null, notes: null, autopay: false, priority: 'survival', everyMonths: 1,
  nextDue: '2030-01-15', dueDay: 15, expectedCents: 5_000, amountIsEstimate: true, balanceCents: null, paidFrom: 'checking',
  saveAhead: false, heldIn: null, leadDays: [7], consequence: null, ...over,
});
