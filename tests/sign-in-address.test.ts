import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testServer } from './server.ts';

/** The router reads %61 as "a", so an address can be written in many ways and still reach the same place. */
const disguises = (url: string) => [url.replace('/api', '/%61pi'), url.replace('/api', '/a%70i'), url.replace('/api', '/%61%70%69')];

describe('an address written in another way', () => {
  let s: ReturnType<typeof testServer>;
  beforeEach(async () => {
    s = testServer();
    await s.setup();
  });
  afterEach(() => s.close());

  it('needs a sign-in to read anything', async () => {
    s.signOut();
    for (const plain of ['/api/state', '/api/audit', '/api/export', '/api/payments', '/api/months', '/api/calendar.ics']) {
      for (const url of [plain, ...disguises(plain)]) expect((await s.send('GET', url)).statusCode, url).toBe(401);
    }
  });

  it('needs a sign-in to add a person', async () => {
    s.signOut();
    for (const url of disguises('/api/people')) {
      expect((await s.send('POST', url, { name: 'Stranger', password: 'an invented password' })).statusCode, url).toBe(401);
    }
    expect(s.db.prepare('SELECT count(*) AS n FROM people').get()).toEqual({ n: 1 });
  });

  it('refuses a change from another site', async () => {
    for (const url of disguises('/api/backup')) {
      expect((await s.send('POST', url, undefined, { 'x-duewright': '' })).statusCode, url).toBe(403);
    }
  });

  it('counts toward the limit on password checks', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 25; i++) codes.push((await s.send('POST', '/%61pi/login', { name: `Nobody ${i}`, password: 'wrong' })).statusCode);
    expect(codes.at(-1)).toBe(429);
  });

  it('cannot reach out of practice', async () => {
    await s.send('POST', '/api/practice/start');
    for (const url of ['/api/backup', '/api/%62ackup', '/%61pi/backup']) {
      expect((await s.send('POST', url, undefined, { 'x-duewright-practice': '1' })).statusCode, url).toBe(400);
    }
  });
});
