import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/server/app.ts';
import { openDatabase } from '../src/server/db.ts';
import { migrations } from '../src/server/migrations.ts';

let folder: string;
let file: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'duewright-'));
  file = join(folder, 'test.db');
});
afterEach(() => rmSync(folder, { recursive: true }));

const next = (sql: string) => [...migrations, { version: migrations.length + 1, name: 'test', sql }];
const addPerson = "INSERT INTO people (id, name, created_at) VALUES ('a', 'Alex', '2030-01-01')";
const addBill = (expected: string) =>
  `INSERT INTO bills (id, name, priority, due_day, expected_cents, paid_from, start_date)
   VALUES ('b', 'Sample', 'required', 31, ${expected}, 'checking', '2030-01-01')`;

describe('database', () => {
  it('creates a new database with three empty plans and no backup', () => {
    const db = openDatabase(file);
    expect(db.prepare('SELECT name, living_cents FROM plans ORDER BY name').all()).toEqual([
      { name: 'December', living_cents: 0 }, { name: 'Normal', living_cents: 0 }, { name: 'Tight Month', living_cents: 0 },
    ]);
    expect(db.prepare('SELECT count(*) AS n FROM bills').get()).toEqual({ n: 0 });
    db.close();
    openDatabase(file).close();
    expect(readdirSync(folder)).not.toContain('backups');
  });
  it('stores money only as whole, non-negative cents', () => {
    const db = openDatabase(file);
    expect(() => db.exec(addBill('10.5'))).toThrow(/INTEGER/);
    expect(() => db.exec(addBill('-1'))).toThrow(/CHECK/);
    db.exec(addBill('1050'));
    db.close();
  });
  it('allows one active session, and one session per month', () => {
    const db = openDatabase(file);
    db.exec(addPerson);
    const add = db.prepare("INSERT INTO sessions (id, month, status, started_by, started_at) VALUES (?, ?, ?, 'a', '2030-01-03')");
    add.run('s1', '2030-01', 'active');
    expect(() => add.run('s2', '2030-02', 'active')).toThrow(/UNIQUE/);
    expect(() => add.run('s3', '2030-01', 'completed')).toThrow(/UNIQUE/);
    db.close();
  });
  it('makes a complete backup before changing an existing database', () => {
    const db = openDatabase(file);
    db.exec(addPerson);
    db.close();
    openDatabase(file, next('DELETE FROM people')).close();
    const backups = readdirSync(join(folder, 'backups'));
    expect(backups).toHaveLength(1);
    const copy = new Database(join(folder, 'backups', backups[0]!), { readonly: true });
    expect(copy.prepare('SELECT name FROM people').all()).toEqual([{ name: 'Alex' }]);
    expect(copy.pragma('user_version', { simple: true })).toBe(migrations.length);
    copy.close();
  });
  it('undoes a migration that fails part way', () => {
    const db = openDatabase(file);
    db.exec(addPerson);
    db.close();
    expect(() => openDatabase(file, next('DELETE FROM people; SELECT * FROM missing;'))).toThrow(/missing/);
    const again = openDatabase(file);
    expect(again.prepare('SELECT count(*) AS n FROM people').get()).toEqual({ n: 1 });
    again.close();
  });
  it('refuses a database from a newer release', () => {
    openDatabase(file, next('SELECT 1')).close();
    expect(() => openDatabase(file)).toThrow(/newer release/);
  });
  it('answers the health check', async () => {
    const db = openDatabase(file);
    const app = buildApp(db, { backupFolder: join(folder, 'backups'), version: 'test' });
    const res = await app.inject('/healthz');
    expect([res.statusCode, res.json()]).toEqual([200, { status: 'ok' }]);
    await app.close();
    db.close();
  });
});
