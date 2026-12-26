import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';

const COST = { N: 32_768, r: 8, p: 1 };
const SESSION_MS = 30 * 86_400_000;
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60_000;
export const MIN_PASSWORD = 10;

const derive = (password: string, salt: Buffer, length: number, cost: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, length, { ...cost, maxmem: 128 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key));
  });

export async function hashPassword(password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new UserError(`Use a password of at least ${MIN_PASSWORD} characters`);
  const salt = randomBytes(16);
  const key = await derive(password, salt, 32, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function matches(password: string, stored: string): Promise<boolean> {
  const [, N, r, p, salt, key] = stored.split('$');
  const expected = Buffer.from(key!, 'base64');
  const actual = await derive(password, Buffer.from(salt!, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(actual, expected);
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
// Checked when the name is unknown, so a wrong name takes as long as a wrong password.
const decoy = hashPassword(randomBytes(16).toString('hex'));

export type Person = { id: string; name: string };

/** Checks a name and password, allowing a few wrong tries before a wait. */
export async function signIn(db: Db, name: string, password: string, now = Date.now()): Promise<Person> {
  const key = name.trim().toLowerCase();
  db.prepare('DELETE FROM login_failures WHERE at <= ?').run(now - LOCK_MS);
  const { n } = db.prepare('SELECT count(*) AS n FROM login_failures WHERE name = ?').get(key) as { n: number };
  if (n >= MAX_FAILURES) throw new UserError('Too many wrong tries. Wait 15 minutes, then try again.', 429);
  // Counted before the slow check, so parallel guesses cannot slip past the limit.
  const { lastInsertRowid } = db.prepare('INSERT INTO login_failures (name, at) VALUES (?, ?)').run(key, now);
  const person = db.prepare('SELECT id, name, password_hash FROM people WHERE lower(name) = ?').get(key) as
    | (Person & { password_hash: string | null }) | undefined;
  const ok = await matches(password, person?.password_hash ?? (await decoy));
  if (!ok || !person?.password_hash) throw new UserError('That name and password do not match', 401);
  db.prepare('DELETE FROM login_failures WHERE name = ? OR rowid = ?').run(key, lastInsertRowid);
  return { id: person.id, name: person.name };
}

export function startLogin(db: Db, personId: string, now = Date.now()): { token: string; maxAgeSeconds: number } {
  const token = randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM login_sessions WHERE expires_at <= ?').run(now);
  db.prepare('INSERT INTO login_sessions (token_hash, person_id, expires_at) VALUES (?, ?, ?)')
    .run(hashToken(token), personId, now + SESSION_MS);
  return { token, maxAgeSeconds: SESSION_MS / 1000 };
}

export const personFor = (db: Db, token: string, now = Date.now()): Person | undefined =>
  db.prepare(`SELECT p.id, p.name FROM login_sessions s JOIN people p ON p.id = s.person_id
              WHERE s.token_hash = ? AND s.expires_at > ?`).get(hashToken(token), now) as Person | undefined;

export const endLogin = (db: Db, token: string) =>
  db.prepare('DELETE FROM login_sessions WHERE token_hash = ?').run(hashToken(token));

/** Gives someone a new random password and signs them out everywhere. Not reachable from the app: only from the server itself. */
export async function resetPassword(db: Db, name: string): Promise<{ person: Person; password: string }> {
  const people = db.prepare('SELECT id, name FROM people WHERE password_hash IS NOT NULL ORDER BY rowid').all() as Person[];
  const person = people.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  if (!person) throw new UserError(`${name.trim() ? `Nobody called "${name.trim()}" can sign in.` : 'Say whose password to reset.'} People here: ${people.map((p) => p.name).join(', ') || 'none'}`);
  const password = randomBytes(12).toString('base64url').replace(/(.{4})(?=.)/g, '$1.');
  const hash = await hashPassword(password);
  db.transaction(() => {
    db.prepare('UPDATE people SET password_hash = ? WHERE id = ?').run(hash, person.id);
    db.prepare('DELETE FROM login_sessions WHERE person_id = ?').run(person.id);
    db.prepare('DELETE FROM login_failures WHERE name = ?').run(person.name.toLowerCase());
  })();
  return { person, password };
}
