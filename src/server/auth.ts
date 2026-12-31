import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';
import { audit, getSetting, setSetting } from './store.ts';
import { hasTwoStep, turnOff, useCode } from './two-step.ts';

/** One of the settings OWASP recommends for scrypt. A higher `p` takes longer, but no more memory. */
const COST = { N: 32_768, r: 8, p: 3 };
const SESSION_MS = 30 * 86_400_000;
export const MAX_FAILURES = 5;
/** For one name, from every place that person has not signed in from before. */
export const MAX_FAILURES_ANYWHERE = 20;
export const LOCK_MS = 15 * 60_000;
export const MIN_PASSWORD = 10;

const derive = (password: string, salt: Buffer, length: number, cost: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, length, { ...cost, maxmem: 128 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key));
  });

export async function hashPassword(password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new UserError(`Use a password of at least ${MIN_PASSWORD} characters`);
  return encode(password);
}
async function encode(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 32, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function matches(password: string, stored: string): Promise<boolean> {
  const [, N, r, p, salt, key] = stored.split('$');
  const expected = Buffer.from(key!, 'base64');
  const actual = await derive(password, Buffer.from(salt!, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
  // An older password is quicker to check. Taking as long as for a name nobody has keeps the time from telling which names exist.
  if (Number(p) < COST.p) await derive(password, Buffer.from(salt!, 'base64'), expected.length, { ...COST, p: COST.p - Number(p) });
  return timingSafeEqual(actual, expected);
}

const passwordOf = (db: Db, personId: string) =>
  (db.prepare('SELECT password_hash FROM people WHERE id = ?').get(personId) as { password_hash: string | null } | undefined)?.password_hash ?? null;
const isOlder = (stored: string) => Number(stored.split('$')[3]) < COST.p;
/** Whether this is the person's password. One saved by an earlier version is saved again the newer way. */
async function verify(db: Db, personId: string, password: string, stored: string): Promise<boolean> {
  if (!(await matches(password, stored))) return false;
  if (isOlder(stored)) {
    const newer = await encode(password);
    if (db.prepare('UPDATE people SET password_hash = ? WHERE id = ? AND password_hash = ?').run(newer, personId, stored).changes === 1) return true;
  }
  // Read again, as the account can be turned off or get a new password during the slow check. Another sign-in may also have just saved it the newer way.
  const now = passwordOf(db, personId);
  return now === stored || (now !== null && verify(db, personId, password, now));
}
/** For after a slow step: the account may have been turned off meanwhile. */
export function assertAccount(db: Db, person: Person): void {
  if (passwordOf(db, person.id) === null) throw new UserError('Please sign in', 401);
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
// Checked when the name is unknown, so a wrong name takes as long as a wrong password.
const decoy = hashPassword(randomBytes(16).toString('hex'));

export type Person = { id: string; name: string };

/** Where a sign-in comes from. `device` is what a browser that signed in before has kept. */
export type From = { address: string; device: string | null };
/** How many wrong tries a key may have. Every key but a plain name starts with a tab, which no typed name can. */
type Limits = Array<[key: string, max: number]>;

const deviceSign = (db: Db, text: string) => {
  let key = getSetting(db, 'deviceKey');
  if (!key) setSetting(db, 'deviceKey', (key = randomBytes(32).toString('base64url')));
  return createHmac('sha256', key).update(text).digest('base64url');
};
/** Kept by a browser after signing in. It opens nothing: it only means that a stranger's wrong tries do not count against this browser. */
export function newDevice(db: Db, personId: string): string {
  const id = `${personId}.${randomBytes(12).toString('base64url')}`;
  return `${id}.${deviceSign(db, id)}`;
}
/** Whose device it is, or null when it was not made here. */
export function deviceOwner(db: Db, device: string | null): string | null {
  const [personId, random, sign] = (device ?? '').split('.');
  if (!personId || !random || !sign) return null;
  const [given, right] = [Buffer.from(sign), Buffer.from(deviceSign(db, `${personId}.${random}`))];
  return given.length === right.length && timingSafeEqual(given, right) ? personId : null;
}
function limitsFor(db: Db, name: string, from: From): Limits {
  const key = name.trim().toLowerCase();
  const person = db.prepare('SELECT id FROM people WHERE lower(name) = ?').get(key) as { id: string } | undefined;
  if (person && deviceOwner(db, from.device) === person.id) return [[`\tdevice ${from.device}`, MAX_FAILURES]];
  return [[`\tfrom ${from.address} ${key}`, MAX_FAILURES], [key, MAX_FAILURES_ANYWHERE]];
}

/**
 * Checks a name and password, then the second step if `secondStep` asks for one, allowing a few wrong tries before a wait.
 * Wrong tries are forgotten only once everything is right. Otherwise someone who knows the password could guess codes for ever.
 */
async function check(db: Db, name: string, password: string, secondStep: (person: Person) => 'ok' | 'wrong' | 'missing', now: number, limits: Limits): Promise<Person | null> {
  const key = name.trim().toLowerCase();
  db.prepare('DELETE FROM login_failures WHERE at <= ?').run(now - LOCK_MS);
  const count = db.prepare('SELECT count(*) AS n FROM login_failures WHERE name = ?');
  if (limits.some(([k, max]) => (count.get(k) as { n: number }).n >= max)) throw new UserError('Too many wrong tries. Wait 15 minutes, then try again.', 429);
  // Counted before the slow check, so parallel guesses cannot slip past the limit.
  const added = limits.map(([k]) => db.prepare('INSERT INTO login_failures (name, at) VALUES (?, ?)').run(k, now).lastInsertRowid);
  const person = db.prepare('SELECT id, name, password_hash FROM people WHERE lower(name) = ?').get(key) as
    | (Person & { password_hash: string | null }) | undefined;
  const ok = person?.password_hash ? await verify(db, person.id, password, person.password_hash) : (await matches(password, await decoy), false);
  if (!ok || !person) throw new UserError('That name and password do not match', 401);
  const found = { id: person.id, name: person.name };
  const second = secondStep(found);
  if (second === 'wrong') throw new UserError('That code is not right. Use the newest one in your authenticator app.', 401);
  if (second === 'missing') {
    for (const id of added) db.prepare('DELETE FROM login_failures WHERE rowid = ?').run(id);
    return null;
  }
  for (const [k] of limits) db.prepare('DELETE FROM login_failures WHERE name = ?').run(k);
  return found;
}

/** Null means the password is right, but this person's second step is still needed. */
export async function signIn(db: Db, name: string, password: string, code: string | null = null, now = Date.now(), from: From = { address: 'unknown', device: null }): Promise<Person | null> {
  try {
    return await check(db, name, password, (p) => (!hasTwoStep(db, p.id) ? 'ok' : code === null ? 'missing' : useCode(db, p.id, code, now) ? 'ok' : 'wrong'), now, limitsFor(db, name, from));
  } catch (error) {
    if (error instanceof UserError && error.status === 401) noteFailure(db, name, from.address, now);
    throw error;
  }
}

const ADD_UP_MS = 3_600_000;
/** Puts failed sign-ins in the history. Tries within an hour add up in one line, so a stranger cannot fill it. */
function noteFailure(db: Db, name: string, address: string, now: number): void {
  const person = db.prepare('SELECT id, name FROM people WHERE lower(name) = ? AND password_hash IS NOT NULL').get(name.trim().toLowerCase()) as Person | undefined;
  // What was typed is left out when nobody has that name: it could be a password.
  const as = person ? `as ${person.name}` : 'with a name nobody here has';
  const last = db.prepare("SELECT id, detail FROM audit_log WHERE action = 'sign_in_failed' AND at > ? AND detail LIKE ? ESCAPE '!' ORDER BY id DESC")
    .get(new Date(now - ADD_UP_MS).toISOString(), `% failed sign-in% ${as.replace(/[!%_]/g, '!$&')}. The last came from %`) as { id: number; detail: string } | undefined;
  const tries = last ? parseInt(last.detail, 10) + 1 : 1;
  const detail = `${tries} failed sign-in${tries === 1 ? '' : 's'} ${as}. The last came from ${address}`;
  if (last) db.prepare('UPDATE audit_log SET detail = ? WHERE id = ?').run(detail, last.id);
  else audit(db, null, 'sign_in_failed', detail);
}

/** Asks someone who is already signed in for their password again, and for a code when one is given. A wrong one does not sign them out. */
export async function confirmPassword(db: Db, person: Person, password: string, code: string | null = null, now = Date.now()): Promise<void> {
  try {
    await check(db, person.name, password, (p) => (code === null || useCode(db, p.id, code, now) ? 'ok' : 'wrong'), now, [[`\tsigned in ${person.id}`, MAX_FAILURES]]);
  } catch (error) {
    if (error instanceof UserError && error.status === 401) throw new UserError(error.message.replace('That name and password do not match', 'That is not your password'));
    throw error;
  }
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

/** Ends someone's account, but keeps their name on everything they recorded. They are then like a person from old records, who can be given an account again. */
export function turnOffAccount(db: Db, personId: string): Person {
  const person = db.prepare('SELECT id, name FROM people WHERE id = ? AND password_hash IS NOT NULL').get(personId) as Person | undefined;
  if (!person) throw new UserError('That person has no account', 404);
  turnOff(db, person.id);
  db.prepare('UPDATE people SET password_hash = NULL WHERE id = ?').run(person.id);
  db.prepare('DELETE FROM login_sessions WHERE person_id = ?').run(person.id);
  return person;
}

/** Gives someone a new random password, turns off their second step and signs them out everywhere. Not reachable from the app: only from the server itself. */
export async function resetPassword(db: Db, name: string): Promise<{ person: Person; password: string; hadTwoStep: boolean }> {
  const people = db.prepare('SELECT id, name FROM people WHERE password_hash IS NOT NULL ORDER BY rowid').all() as Person[];
  const person = people.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  if (!person) throw new UserError(`${name.trim() ? `Nobody called "${name.trim()}" can sign in.` : 'Say whose password to reset.'} People here: ${people.map((p) => p.name).join(', ') || 'none'}`);
  const password = randomBytes(12).toString('base64url').replace(/(.{4})(?=.)/g, '$1.');
  const hash = await hashPassword(password);
  const hadTwoStep = hasTwoStep(db, person.id);
  db.transaction(() => {
    turnOff(db, person.id);
    db.prepare('UPDATE people SET password_hash = ? WHERE id = ?').run(hash, person.id);
    db.prepare('DELETE FROM login_sessions WHERE person_id = ?').run(person.id);
    // Every kind of wrong try, for everyone: whoever runs this wants people to get in again.
    db.prepare('DELETE FROM login_failures').run();
  })();
  return { person, password, hadTwoStep };
}
