import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { testServer } from './server.ts';

let s: ReturnType<typeof testServer>;
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-01-10T12:00:00Z') }); s = testServer(); });
afterEach(async () => { await s.close(); vi.useRealTimers(); });

test('trying many different names is slowed down, without shutting out people already signed in', async () => {
  expect((await s.setup()).statusCode).toBe(200);
  const guess = (i: number) => s.app.inject({
    method: 'POST', url: '/api/login', headers: { 'x-duewright': '1' }, payload: { name: `Name ${i}`, password: 'a wrong password' },
  });
  const codes = (await Promise.all(Array.from({ length: 60 }, (_, i) => guess(i)))).map((r) => r.statusCode);
  expect(codes.filter((c) => c === 401).length).toBeLessThanOrEqual(20);
  expect(codes.at(-1)).toBe(429);
  expect((await s.send('GET', '/api/state')).statusCode).toBe(200);

  vi.setSystemTime(new Date('2030-01-10T12:01:01Z'));
  expect((await s.send('POST', '/api/login', { name: 'Alex', password: 'correct horse' })).statusCode).toBe(200);
});

test('a signed-in browser cannot get round the limit when it checks passwords', async () => {
  await s.setup();
  const codes = [];
  for (let i = 0; i < 25; i++) codes.push((await s.send('POST', '/api/password?x', { current: 'correct horse', next: 'short' })).statusCode);
  expect(codes.at(0)).toBe(400);
  expect(codes.at(-1)).toBe(429);
});
