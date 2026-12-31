import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearOldBackups, createBackup, exportData, lastBackup, nightlyBackup, restoreData, stamp } from '../src/server/backup.ts';
import type { Export } from '../src/server/backup.ts';
import { openDatabase, versionOf } from '../src/server/db.ts';
import type { Db } from '../src/server/db.ts';
import { migrations } from '../src/server/migrations.ts';
import { testServer } from './server.ts';

/** At least one invented row in every household table. */
function fillEverything(db: Db) {
  db.exec(`
    INSERT INTO people VALUES ('a', 'Alex', 'scrypt$x', '2030-01-01'), ('b', 'Zoë "Z" O''Neil', NULL, '2030-01-01');
    INSERT INTO settings VALUES ('billDay', '3');
    INSERT INTO accounts (id, name, type, last_four, able_features, balance_cents, balance_on) VALUES ('sav', 'Savings', 'savings', '1234', 1, 61000, '2030-01-03');
    INSERT INTO cards VALUES ('c', 'Card', NULL, NULL, NULL, 30000, 2500, 1999, 12, NULL${versionOf(db) >= 5 ? ", '2030-01-20'" : ''}${versionOf(db) >= 7 ? ', 9000, 100000' : ''}${versionOf(db) >= 12 ? ', 500' : ''});
    INSERT INTO bills (id, name, priority, every_months, next_due, due_day, expected_cents, paid_from, save_ahead, start_date, notes)
      VALUES ('tax', 'Tax', 'required', 12, '2031-02-28', 31, 60000, 'savings', 1, '2029-01-01', 'Line one' || char(10) || 'Line two');
    INSERT INTO bills (id, name, priority, due_day, expected_cents, balance_cents, paid_from, start_date)
      VALUES ('debt', 'Clinic', 'flexible', 1, 0, 90000, 'checking', '2029-01-01');
    INSERT INTO not_paying (id, bill_id, mode, reason, decided_by, decided_on) VALUES ('n', 'debt', 'none', 'Our choice', 'a', '2030-01-01');
    INSERT INTO debt_items VALUES ('d', 'debt', 'Letter', '2030-02-01', NULL, 0);
    INSERT INTO funds VALUES ('f', 'Tax', 'bill', 'tax', 'sav', 11000, NULL, '2030-01'), ('e', 'Emergency', 'emergency', NULL, 'sav', 50000, 100000, NULL);
    INSERT INTO month_plans VALUES ('2030-01', 'normal', '{"livingCents":15000}');
    INSERT INTO sessions VALUES ('s', '2030-01', 'completed', 'a', '2030-01-03', '2030-01-03', '{}');
    INSERT INTO payments VALUES ('p', 'tax', NULL, 's', 'Tax', '2030-01-31', 60000, 60000, 'f', 'savings', '2030-01-03', 'a', 'OK-1', 1, NULL${versionOf(db) >= 12 ? ", '{}'" : ''}${versionOf(db) >= 13 ? ", 'sav'" : ''}${versionOf(db) >= 15 ? ', 1' : ''}${versionOf(db) >= 17 ? ', NULL' : ''});
    INSERT INTO skips VALUES ('k', 's', NULL, 'c', 'Waiting', 'b');
    INSERT INTO fund_movements VALUES ('m', 'f', -60000, 'Paid', 's', 'p', '2030-01-03', 'a');
    INSERT INTO audit_log VALUES (7, '2030-01-03', 'a', 'note', 'Hello'), (9, '2030-01-04', NULL, 'note', 'Later');
  `);
  // An older database does not have these tables yet.
  if (versionOf(db) >= 13) db.exec(`
    INSERT INTO bill_notes VALUES ('bn', 'tax', NULL, 'Called, they waived the fee', '2030-01-03', 'a'), ('cn', NULL, 'c', 'New card', '2030-01-04', 'b');
    INSERT INTO transfers VALUES ('tr', NULL, 'sav', 5000, 'Set aside for Tax', '2030-01-03', 'a'${versionOf(db) >= 15 ? ', 1, 1' : ''}${versionOf(db) >= 17 ? ', 0' : ''});
  `);
  if (versionOf(db) >= 4) db.exec("INSERT INTO pushes_sent VALUES ('due', 'tax', '2031-02-28', 30, '2031-01-29T14:00:00Z')");
  if (versionOf(db) >= 8) db.exec("UPDATE bills SET price_seen_cents = 60000 WHERE id = 'tax'");
  if (versionOf(db) >= 9) db.exec("UPDATE bills SET is_subscription = 1 WHERE id = 'tax'");
  if (versionOf(db) >= 10) db.exec("INSERT INTO accounts (id, name, type, closed_on) VALUES ('old', 'Old bank', 'savings', '2030-01-02')");
  if (versionOf(db) >= 7) db.exec("INSERT INTO follow_ups VALUES ('u', 'Odd letter', '2030-01-03', 'a', NULL)");
  if (versionOf(db) >= 6) db.exec(`
    INSERT INTO emails_sent VALUES ('due', 'tax', '2031-02-28', 30, '2031-01-29T14:00:00Z');
    INSERT INTO two_step VALUES ('a', 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', 5);
    INSERT INTO backup_codes VALUES ('x', 'a');
  `);
  if (versionOf(db) >= 3) db.exec(`
    INSERT INTO tasks VALUES ('t', 'Yearly form', NULL, '2031-01-10', 10, 12, 14, NULL);
    INSERT INTO account_events VALUES ('x', 'sav', 'checkup', '2030-02-02', 'a');
    INSERT INTO snoozes VALUES ('due', 'tax', '2031-02-28', '2031-01-30');
  `);
}

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'duewright-')); });
afterEach(() => rmSync(folder, { recursive: true }));
const open = (name: string) => openDatabase(join(folder, name, 'test.db'));
const throughFile = (data: Export): Export => JSON.parse(JSON.stringify(data));

describe('backup and restore', () => {
  it('11: backup, wipe, restore gives identical data', () => {
    const original = open('one');
    fillEverything(original);
    const saved = exportData(original);
    for (const [table, rows] of Object.entries(saved.tables)) expect(rows.length, `${table} must be covered by this test`).toBeGreaterThan(0);
    original.close();
    rmSync(join(folder, 'one'), { recursive: true });

    const fresh = open('one');
    expect(exportData(fresh).tables).not.toEqual(saved.tables);
    restoreData(fresh, throughFile(saved), join(folder, 'one', 'backups'));
    expect(exportData(fresh).tables).toEqual(saved.tables);
    expect(fresh.pragma('foreign_key_check')).toEqual([]);
    fresh.close();
  });
  it('11: the nightly file opens as an identical database', () => {
    const db = open('one');
    fillEverything(db);
    const file = nightlyBackup(db, join(folder, 'backups'), 'America/New_York')!;
    const copy = openDatabase(file);
    expect(exportData(copy).tables).toEqual(exportData(db).tables);
    copy.close();
    db.close();
  });
  it('restores a file made by an older version', () => {
    const old = openDatabase(join(folder, 'old', 'test.db'), migrations.slice(0, 1));
    fillEverything(old);
    const saved = exportData(old);
    old.close();
    const db = open('new');
    restoreData(db, throughFile(saved), join(folder, 'backups'));
    expect(exportData(db).tables).toMatchObject(saved.tables);
    db.close();
  });
  it('leaves everything alone if the file is wrong, and backs up before a good restore', () => {
    const db = open('one');
    fillEverything(db);
    const before = exportData(db).tables;
    const good = throughFile(exportData(db));
    const { bills: _, ...withoutBills } = good.tables;
    const bad: unknown[] = [
      null, {}, { format: 'duewright-backup' }, { ...good, schemaVersion: 99 }, { ...good, tables: withoutBills },
      { ...good, tables: { ...good.tables, extra: [] } }, { ...good, tables: { ...good.tables, people: [] } },
      { ...good, tables: { ...good.tables, settings: [{ key: 'x' }] } },
      { ...good, tables: { ...good.tables, cards: good.tables.cards!.map((c) => ({ ...c, balance_cents: 1.5 })) } },
    ];
    for (const file of bad) expect(() => restoreData(db, file as Export, join(folder, 'backups')), JSON.stringify(file)?.slice(0, 60)).toThrow();
    expect(exportData(db).tables).toEqual(before);
    expect(lastBackup(join(folder, 'backups'))).toBeNull();
    restoreData(db, good, join(folder, 'backups'));
    expect(readdirSync(join(folder, 'backups'))).toEqual([expect.stringMatching(/^before-restore-.*\.db$/)]);
    db.close();
  });
  it('makes one nightly copy per day and keeps the newest 30', () => {
    const db = open('one');
    const backups = join(folder, 'backups');
    for (let day = 0; day < 33; day++) nightlyBackup(db, backups, 'America/New_York', new Date(Date.UTC(2030, 0, 1 + day, 12)));
    expect(nightlyBackup(db, backups, 'America/New_York', new Date(Date.UTC(2030, 1, 2, 20)))).toBeNull();
    createBackup(db, backups, 'manual-x');
    writeFileSync(join(backups, 'note.txt'), 'mine');
    nightlyBackup(db, backups, 'America/New_York', new Date(Date.UTC(2030, 1, 3, 12)));
    const files = readdirSync(backups);
    expect(files.filter((f) => f.startsWith('nightly'))).toHaveLength(30);
    expect(files).toEqual(expect.arrayContaining(['manual-x.db', 'note.txt', 'nightly-2030-02-03.db']));
    expect(files.some((f) => f.endsWith('.partial'))).toBe(false);
    db.close();
  });
  describe('clearing out old backups', () => {
    const backups = () => join(folder, 'backups');
    const now = new Date(Date.UTC(2030, 5, 1, 12));
    const ago = (days: number) => stamp(new Date(now.getTime() - days * 86_400_000));
    const put = (...names: string[]) => { mkdirSync(backups(), { recursive: true }); for (const n of names) writeFileSync(join(backups(), n), 'x'); };
    const left = () => readdirSync(backups()).sort();

    it('removes only those past the newest five of their kind that are also over 90 days old', () => {
      for (const kind of ['manual', 'before-update', 'before-restore', 'before-import', 'before-sample-removal']) {
        put(...[1, 2, 3, 4, 89, 90, 91, 200].map((d) => `${kind}-${ago(d)}.db`));
        expect(clearOldBackups(backups(), now).sort(), kind).toEqual([`${kind}-${ago(200)}.db`, `${kind}-${ago(91)}.db`]);
      }
    });
    it('always keeps the newest five, however old they are', () => {
      const all = [300, 400, 500, 600, 700].map((d) => `before-update-${ago(d)}.db`);
      put(...all, `before-update-${ago(800)}.db`);
      clearOldBackups(backups(), now);
      expect(left()).toEqual([...all].sort());
    });
    it('counts copies made before a database upgrade together, by date and not by version', () => {
      put(...[9, 10, 11, 12, 13, 14].map((v, i) => `before-migration-v${v}-${ago(600 - i * 100)}.db`));
      expect(clearOldBackups(backups(), now)).toEqual([`before-migration-v9-${ago(600)}.db`]);
    });
    it('never touches a file it did not name itself', () => {
      const others = ['manual-x.db', 'mine.db', `${ago(900)}.db`, `manual-${ago(900)}.db.partial`, `copy-of-manual-${ago(900)}.db`, `manual-${ago(900)}.db.bak`, 'manual-2020-99-99T00-00-00-000Z.db', 'nightly-2020-01-01.db'];
      put(...others, ...[1, 2, 3, 4, 5].map((d) => `manual-${ago(d)}.db`));
      expect(clearOldBackups(backups(), now)).toEqual([]);
      expect(left()).toEqual(expect.arrayContaining(others));
    });
    it('happens only after a new nightly backup was made', () => {
      const db = open('one');
      const old = `manual-${ago(200)}.db`;
      put(old, ...[1, 2, 3, 4, 5].map((d) => `manual-${ago(d)}.db`));
      nightlyBackup(db, backups(), 'America/New_York', now);
      expect(left()).not.toContain(old);
      put(old);
      expect(nightlyBackup(db, backups(), 'America/New_York', now)).toBeNull();
      expect(left()).toContain(old);
      db.close();
    });
  });
  it('works through the app, without exporting sign-ins, and signs everyone out after a restore', async () => {
    const s = testServer();
    await s.setup();
    const file = (await s.send('POST', '/api/export', { password: 'correct horse' })).json();
    expect(Object.keys(file.tables)).not.toContain('login_sessions');
    await s.ok('PUT', '/api/settings', { billDay: 9, timeZone: 'America/New_York' });
    expect((await s.send('POST', '/api/restore', { password: 'correct horse', file })).statusCode).toBe(200);
    expect((await s.send('GET', '/api/state')).statusCode).toBe(401);
    const state = await s.ok('POST', '/api/login', { name: 'Alex', password: 'correct horse' });
    expect(state.settings.billDaySet).toBe(false);
    expect(state.lastBackup).not.toBeNull();
    await s.close();
  });
  it('refuses a file that Duewright could not work with afterwards, and changes nothing', async () => {
    const s = testServer();
    await s.setup();
    await s.ok('PUT', '/api/settings', { billDay: 9, timeZone: 'America/New_York' });
    const good = (await s.send('POST', '/api/export', { password: 'correct horse' })).json() as Export;
    const before = await s.ok('GET', '/api/state');
    const setting = (key: string, value: string) => (file: Export) => { file.tables.settings = [...file.tables.settings!.filter((r) => r.key !== key), { key, value }]; };
    for (const spoil of [setting('timeZone', 'Nowhere/Bad'), setting('paydays', '{"days":'), (file: Export) => { for (const p of file.tables.people!) p.password_hash = null; }]) {
      const file = structuredClone(good);
      spoil(file);
      const res = await s.send('POST', '/api/restore', { password: 'correct horse', file });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toContain('Nothing was changed');
      expect((await s.app.inject('/api/status')).json()).toEqual({ needsSetup: false });
      expect((await s.ok('GET', '/api/state')).settings).toEqual(before.settings);
    }
    expect(readdirSync(s.backupFolder)).toEqual([]);
    expect((await s.send('POST', '/api/restore', { password: 'correct horse', file: good })).statusCode).toBe(200);
    await s.close();
  });
  it('gives the date of the newest backup that was checked, not of a copy made before an upgrade', () => {
    const backups = join(folder, 'backups');
    mkdirSync(backups);
    const put = (name: string, day: number) => { writeFileSync(join(backups, name), ''); utimesSync(join(backups, name), new Date(Date.UTC(2030, 0, day)), new Date(Date.UTC(2030, 0, day))); };
    put(`before-migration-v9-${stamp()}.db`, 9);
    put('mine.db', 8);
    expect(lastBackup(backups)).toBeNull();
    put('nightly-2030-01-02.db', 2);
    expect(lastBackup(backups)).toBe('2030-01-02T00:00:00.000Z');
    for (const [i, kind] of ['manual', 'before-update', 'before-restore', 'before-import', 'before-sample-removal'].entries()) {
      put(`${kind}-${stamp()}.db`, i + 3);
      expect(lastBackup(backups), kind).toBe(`2030-01-0${i + 3}T00:00:00.000Z`);
    }
  });
});
