import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { migrations } from './migrations.ts';

export type Db = Database.Database;

export const versionOf = (db: Db) => db.pragma('user_version', { simple: true }) as number;

/** Opens the database and brings it up to date, copying it first if it already holds data. */
export function openDatabase(file: string, pending = migrations): Db {
  mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    migrate(db, file, pending);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function migrate(db: Db, file: string, all: typeof migrations): void {
  const current = versionOf(db);
  const newest = Math.max(0, ...all.map((m) => m.version));
  if (current > newest) {
    throw new Error(`This database is version ${current}, but this release only knows version ${newest}. Install a newer release.`);
  }
  const pending = all.filter((m) => m.version > current);
  if (pending.length === 0) return;
  if (current > 0) backupBeforeMigration(db, file, current);
  db.transaction(() => {
    for (const { version, sql } of pending) {
      db.exec(sql);
      db.pragma(`user_version = ${version}`);
    }
  })();
}

function backupBeforeMigration(db: Db, file: string, version: number): void {
  const folder = join(dirname(file), 'backups');
  mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // VACUUM INTO writes a complete copy, including changes still in the write-ahead log.
  db.prepare('VACUUM INTO ?').run(join(folder, `before-migration-v${version}-${stamp}.db`));
}
