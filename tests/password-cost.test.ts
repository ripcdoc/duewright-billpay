import { randomBytes, scryptSync } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { testServer } from './server.ts';

/** Passwords saved by 1.0.1 and earlier were cheaper to guess. They keep working, and are saved the newer way when used. */
const PASSWORD = 'correct horse';
const old = (password: string) => {
  const salt = randomBytes(16);
  return ['scrypt', 32_768, 8, 1, salt.toString('base64'), scryptSync(password, salt, 32, { N: 32_768, r: 8, p: 1, maxmem: 2 ** 27 }).toString('base64')].join('$');
};
let s: ReturnType<typeof testServer>;
const saved = () => (s.db.prepare('SELECT password_hash AS hash FROM people').get() as { hash: string }).hash;
beforeEach(async () => { s = testServer(); await s.setup(); });
afterEach(() => s.close());
const login = (password = PASSWORD) => s.send('POST', '/api/login', { name: 'Alex', password });

it('saves a new password at the cost OWASP asks for', () => {
  expect(saved()).toMatch(/^scrypt\$32768\$8\$3\$/);
});

it('renews an older one at the next right sign-in, not after a wrong one', async () => {
  const before = old(PASSWORD);
  s.db.prepare('UPDATE people SET password_hash = ?').run(before);
  expect((await login('wrong wrong')).statusCode).toBe(401);
  expect(saved()).toBe(before);
  expect((await login()).statusCode).toBe(200);
  const after = saved();
  expect(after).toMatch(/^scrypt\$32768\$8\$3\$/);
  expect((await login()).statusCode).toBe(200);
  expect((await login('wrong wrong')).statusCode).toBe(401);
  expect(saved()).toBe(after);
});

it('lets several sign-ins at the same moment in while it is renewed', async () => {
  s.db.prepare('UPDATE people SET password_hash = ?').run(old(PASSWORD));
  expect((await Promise.all([login(), login(), login()])).map((r) => r.statusCode)).toEqual([200, 200, 200]);
  expect((await login()).statusCode).toBe(200);
});
