import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { todayIn } from '../money/index.ts';
import { openDatabase, versionOf } from './db.ts';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';
import { migrations } from './migrations.ts';
import { readState } from './store.ts';

const KEEP_NIGHTLY = 30;
/** Sign-in state belongs to this server, not to the household's records. */
const NOT_EXPORTED = ['login_sessions', 'login_failures'];

/** Writes a full copy of the database, checks it, and only then gives it its final name. */
export function createBackup(db: Db, folder: string, name: string): string {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${name}.db`);
  const partial = `${file}.partial`;
  rmSync(partial, { force: true });
  db.prepare('VACUUM INTO ?').run(partial);
  const copy = new Database(partial, { readonly: true });
  const result = copy.pragma('integrity_check', { simple: true });
  copy.close();
  if (result !== 'ok') {
    rmSync(partial, { force: true });
    throw new Error(`Backup failed its check: ${String(result)}`);
  }
  renameSync(partial, file);
  return file;
}

export const stamp = (now = new Date()) => now.toISOString().replace(/[:.]/g, '-');

const NIGHTLY = /^nightly-\d{4}-\d{2}-\d{2}\.db$/;
const KEEP_OF_A_KIND = 5;
const KEEP_DAYS = 90;
/** Every other backup the app makes, by kind, with the moment it was made. Any other name belongs to somebody else. */
const OTHER_BACKUP = /^(manual|before-(?:update|restore|import|sample-removal)|before-migration(?=-v\d+-))(?:-v\d+)?-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.db$/;

/** Removes backups that are more than 90 days old, but never the newest five of a kind. */
export function clearOldBackups(folder: string, now = new Date()): string[] {
  const kinds = new Map<string, Array<{ file: string; at: number }>>();
  for (const file of readdirSync(folder)) {
    const [, kind, day, hour, minute, second, ms] = OTHER_BACKUP.exec(file) ?? [];
    const at = Date.parse(`${day}T${hour}:${minute}:${second}.${ms}Z`);
    if (kind && !Number.isNaN(at)) kinds.set(kind, [...(kinds.get(kind) ?? []), { file, at }]);
  }
  const old = [...kinds.values()].flatMap((backups) => backups.sort((a, b) => b.at - a.at).slice(KEEP_OF_A_KIND))
    .filter(({ at }) => now.getTime() - at > KEEP_DAYS * 86_400_000).map(({ file }) => file);
  for (const file of old) rmSync(join(folder, file));
  return old;
}

/** Makes today's nightly backup if there is none yet. Only then are old backups removed: nightly ones past the newest 30, and others by the rule above. */
export function nightlyBackup(db: Db, folder: string, timeZone: string, now = new Date()): string | null {
  const name = `nightly-${todayIn(now, timeZone)}`;
  if (existsSync(join(folder, `${name}.db`))) return null;
  const file = createBackup(db, folder, name);
  const nightly = readdirSync(folder).filter((f) => NIGHTLY.test(f)).sort();
  for (const old of nightly.slice(0, -KEEP_NIGHTLY)) rmSync(join(folder, old));
  clearOldBackups(folder, now);
  return file;
}

/** A copy made before a database upgrade is not checked, and other files belong to somebody else. */
const wasChecked = (file: string) => NIGHTLY.test(file) || (OTHER_BACKUP.test(file) && !file.startsWith('before-migration'));
/** When the newest checked backup was made, or null. */
export function lastBackup(folder: string): string | null {
  if (!existsSync(folder)) return null;
  const times = readdirSync(folder).filter(wasChecked).map((f) => statSync(join(folder, f)).mtimeMs);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

const LATE_MS = 2 * 86_400_000;
/** The nightly copy has been missed at least once. */
export const isBackupLate = (last: string | null, now = Date.now()) => last === null || now - Date.parse(last) > LATE_MS;

type Row = Record<string, string | number | null>;
export type Export = {
  format: 'duewright-backup';
  schemaVersion: number;
  exportedAt: string;
  tables: Record<string, Row[]>;
};

const tablesOf = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all() as Array<{ name: string }>)
    .map((t) => t.name)
    .filter((name) => !NOT_EXPORTED.includes(name));

/** Every household table, found by asking the database, so a new table cannot be forgotten. */
export function exportData(db: Db, now = new Date()): Export {
  return db.transaction(() => ({
    format: 'duewright-backup' as const,
    schemaVersion: versionOf(db),
    exportedAt: now.toISOString(),
    tables: Object.fromEntries(tablesOf(db).map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all() as Row[]])),
  }))();
}

function fill(db: Db, tables: Record<string, Row[]>): void {
  const names = tablesOf(db);
  const missing = names.filter((n) => !Array.isArray(tables[n]));
  const unknown = Object.keys(tables).filter((n) => !names.includes(n));
  if (missing.length || unknown.length) throw new UserError('That file is not a complete Duewright backup');
  db.transaction(() => {
    db.pragma('defer_foreign_keys = ON');
    for (const name of names) db.prepare(`DELETE FROM "${name}"`).run();
    for (const name of names) {
      const columns = (db.pragma(`table_info("${name}")`) as Array<{ name: string }>).map((c) => c.name);
      const insert = db.prepare(`INSERT INTO "${name}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
      for (const row of tables[name]!) {
        if (row === null || typeof row !== 'object' || Object.keys(row).length !== columns.length || !columns.every((c) => c in row)) {
          throw new UserError('That file is not a complete Duewright backup');
        }
        insert.run(columns.map((c) => row[c]!));
      }
    }
  })();
}

/** The database accepts values that the app cannot work with, such as a time zone that does not exist. So the app reads all of it once. */
function checkUsable(db: Db): void {
  const person = db.prepare('SELECT id, name FROM people WHERE password_hash IS NOT NULL ORDER BY rowid').get() as { id: string; name: string } | undefined;
  if (!person) throw new UserError('Nobody in that backup could sign in. Nothing was changed.');
  try {
    readState(db, person, { version: '', lastBackup: null, backupLate: false, update: null, selfUpdate: null, email: null, practice: false });
  } catch {
    throw new UserError('That backup has something in it that Duewright cannot read. Nothing was changed.');
  }
}

/**
 * Replaces everything with an exported file. The file is first loaded into a scratch database,
 * upgraded there, and read by the app, so a bad file never touches the real one. The current data is backed up first.
 */
export function restoreData(db: Db, data: Export, folder: string): void {
  if (data?.format !== 'duewright-backup' || typeof data.tables !== 'object' || data.tables === null) {
    throw new UserError('That file is not a Duewright backup');
  }
  const newest = versionOf(db);
  if (!Number.isInteger(data.schemaVersion) || data.schemaVersion < 1 || data.schemaVersion > newest) {
    throw new UserError('That backup is from a newer version of Duewright. Update first, then restore it.');
  }
  mkdirSync(folder, { recursive: true });
  const scratch = mkdtempSync(join(folder, 'restore-'));
  try {
    const file = join(scratch, 'check.db');
    const then = openDatabase(file, migrations.filter((m) => m.version <= data.schemaVersion));
    try {
      fill(then, data.tables);
    } catch (error) {
      throw error instanceof UserError ? error : new UserError('That backup is damaged. Nothing was changed.');
    } finally {
      then.close();
    }
    const upgraded = openDatabase(file);
    let tables: Export['tables'];
    try {
      ({ tables } = exportData(upgraded));
      checkUsable(upgraded);
    } finally {
      upgraded.close();
    }
    createBackup(db, folder, `before-restore-${stamp()}`);
    db.transaction(() => {
      db.prepare('DELETE FROM login_sessions').run();
      fill(db, tables);
    })();
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
