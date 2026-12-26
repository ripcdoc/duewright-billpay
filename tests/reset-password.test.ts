import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testServer } from './server.ts';

const run = promisify(execFile);
let s: ReturnType<typeof testServer>;
beforeEach(async () => {
  s = testServer();
  await s.setup();
});
afterEach(() => s.close());
const reset = (...args: string[]) => run(process.execPath, ['src/server/reset-password.ts', ...args], { env: { ...process.env, DUEWRIGHT_DATA_DIR: s.folder } });

it('gives a new password while the app is running, and signs that person out', async () => {
  const login = (password: string) => s.send('POST', '/api/login', { name: 'Alex', password });
  s.db.prepare("INSERT INTO login_failures (name, at) SELECT 'alex', ? FROM json_each(?)").run(Date.now(), JSON.stringify(Array(20).fill(0)));
  expect((await login('correct horse')).statusCode).toBe(429);

  const { stdout } = await reset('ALEX');
  const password = /^New password for Alex: (\S+)$/m.exec(stdout)![1]!;
  expect(password.length).toBeGreaterThanOrEqual(16);
  expect((await s.send('GET', '/api/state')).statusCode).toBe(401);
  expect((await login('correct horse')).statusCode).toBe(401);
  expect((await login(password)).statusCode).toBe(200);
  const log = (await s.send('GET', '/api/audit')).body;
  expect(log).toContain('was reset on the server');
  expect(log).not.toContain(password);

  await expect(reset('Nobody')).rejects.toMatchObject({ code: 1, stderr: 'Nobody called "Nobody" can sign in. People here: Alex\n' });
  await expect(reset()).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('People here: Alex') });
});

it('does not create a database when there is none', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'duewright-'));
  await expect(run(process.execPath, ['src/server/reset-password.ts', 'Alex'], { env: { ...process.env, DUEWRIGHT_DATA_DIR: empty } }))
    .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('no Duewright database') });
  expect(existsSync(join(empty, 'duewright.db'))).toBe(false);
  rmSync(empty, { recursive: true });
});
