import { expect, it } from 'vitest';
import { isBackupLate } from '../src/server/backup.ts';
import { isNewer, updateChecker } from '../src/server/updates.ts';

it('compares versions as numbers', () => {
  expect(isNewer('0.13.0', '0.12.1')).toBe(true);
  expect(isNewer('0.9.0', '0.12.1')).toBe(false);
  expect(isNewer('1.0.0', '0.99.99')).toBe(true);
  expect(isNewer('0.12.1', '0.12.1')).toBe(false);
});

it('asks once a day, tells only when there is a newer version, and stays quiet when it cannot ask', async () => {
  let answer = () => Response.json({ tag_name: 'v0.13.0' });
  const asked: Array<{ url: string; init: RequestInit }> = [];
  const checker = updateChecker('0.12.1', (async (url: string, init: RequestInit) => { asked.push({ url, init }); return answer(); }) as typeof fetch);
  expect(checker.status()).toEqual({ checkedAt: null, newer: null });
  await checker.check(new Date('2030-01-01T00:00:00Z'));
  expect(checker.status()).toEqual({ checkedAt: '2030-01-01T00:00:00.000Z', newer: '0.13.0' });
  // Nothing about this copy, not even its version, is in the question.
  expect(JSON.stringify(asked)).not.toContain('0.12.1');
  await checker.check(new Date('2030-01-01T10:00:00Z'));
  expect(asked).toHaveLength(1);
  for (const bad of [() => new Response('', { status: 503 }), () => Response.json({ tag_name: '"><script>' }), () => { throw new Error('offline'); }]) {
    answer = bad;
    await checker.check(new Date('2030-01-02T10:00:00Z'));
  }
  expect(asked).toHaveLength(4);
  expect(checker.status().newer).toBe('0.13.0');
});

it('calls a backup late after two days, or when there is none', () => {
  const now = Date.parse('2030-01-10T12:00:00Z');
  expect(isBackupLate(null, now)).toBe(true);
  expect(isBackupLate('2030-01-08T11:00:00Z', now)).toBe(true);
  expect(isBackupLate('2030-01-09T00:10:00Z', now)).toBe(false);
});
