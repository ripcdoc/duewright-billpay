import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Person } from './auth.ts';
import type { Db } from './db.ts';

/** Six-digit codes from an authenticator app, as in RFC 6238, with single-use backup codes. */
const STEP_MS = 30_000;
const BACKUP_CODES = 8;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function toBase32(bytes: Buffer): string {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{5}/g)!.map((five) => ALPHABET[parseInt(five, 2)]).join('');
}
function fromBase32(text: string): Buffer {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g)!.map((eight) => parseInt(eight, 2)));
}

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const at = mac[19]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fff_ffff) % 1_000_000).padStart(6, '0');
}
export const stepOf = (now: number) => Math.floor(now / STEP_MS);

/** The time step a code belongs to, or null. One step either way is allowed, for a clock that is a little off. */
const matchingStep = (secret: string, code: string, now: number) =>
  [0, -1, 1].map((off) => stepOf(now) + off).find((step) => codeAt(secret, step) === code) ?? null;

const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');
/** Spaces, dashes and lower case are fine, as people copy codes by hand. */
const clean = (code: string) => code.replace(/[\s-]/g, '').toUpperCase();

/** 160 bits, the size RFC 4226 recommends. */
export const newSecret = () => toBase32(randomBytes(20));

export const hasTwoStep = (db: Db, personId: string) => db.prepare('SELECT 1 FROM two_step WHERE person_id = ?').get(personId) !== undefined;
export const backupCodesLeft = (db: Db, personId: string) =>
  (db.prepare('SELECT count(*) AS n FROM backup_codes WHERE person_id = ?').get(personId) as { n: number }).n;

/** Checks an app code or a backup code and uses it up, so nobody can use the same one again. */
export function useCode(db: Db, personId: string, typed: string, now = Date.now()): boolean {
  const code = clean(typed);
  if (!/^\d{6}$/.test(code)) return db.prepare('DELETE FROM backup_codes WHERE person_id = ? AND code_hash = ?').run(personId, hashCode(code)).changes === 1;
  const row = db.prepare('SELECT secret FROM two_step WHERE person_id = ?').get(personId) as { secret: string } | undefined;
  const step = row ? matchingStep(row.secret, code, now) : null;
  return step !== null && db.prepare('UPDATE two_step SET last_step = ? WHERE person_id = ? AND last_step < ?').run(step, personId, step).changes === 1;
}

/** Turns it on once the app has proved it knows the secret. Returns the backup codes, which are never shown again, or null for a wrong code. */
export function turnOn(db: Db, person: Person, secret: string, typed: string, now = Date.now()): string[] | null {
  const step = matchingStep(secret, clean(typed), now);
  if (step === null) return null;
  const codes = Array.from({ length: BACKUP_CODES }, () => toBase32(randomBytes(10)).slice(0, 10));
  db.transaction(() => {
    turnOff(db, person.id);
    db.prepare('INSERT INTO two_step (person_id, secret, last_step) VALUES (?, ?, ?)').run(person.id, secret, step);
    const add = db.prepare('INSERT INTO backup_codes (code_hash, person_id) VALUES (?, ?)');
    for (const code of codes) add.run(hashCode(code), person.id);
  })();
  return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
}

export function turnOff(db: Db, personId: string): void {
  db.prepare('DELETE FROM two_step WHERE person_id = ?').run(personId);
  db.prepare('DELETE FROM backup_codes WHERE person_id = ?').run(personId);
}
