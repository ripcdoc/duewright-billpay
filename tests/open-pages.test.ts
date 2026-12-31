import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { testServer } from './server.ts';

/**
 * Everything a stranger can reach without signing in. Adding to this list opens a page to the internet on some copies,
 * so a new one needs its own limit on how often it can be asked for, and must give nothing away.
 */
const OPEN = ['GET /healthz', 'GET /api/status', 'POST /api/setup', 'POST /api/login', 'GET /calendar/:key.ics'];

it('refuses a stranger everywhere else', async () => {
  const source = readFileSync('src/server/app.ts', 'utf8');
  const routes = [...source.matchAll(/\bapp\.(get|post|put|patch|delete)(?:<.*?>)?\(\s*'([^']+)'/g)].map((m) => [m[1]!.toUpperCase(), m[2]!] as const);
  // A route written in some other way would be missed here, so it fails instead.
  expect(routes).toHaveLength([...source.matchAll(/\bapp\.(get|post|put|patch|delete|all|route)\b/g)].length);
  const names = routes.map(([method, url]) => `${method} ${url}`);
  expect(names).toEqual(expect.arrayContaining(OPEN));

  const s = testServer();
  await s.setup();
  s.signOut();
  for (const [i, [method, url]] of routes.entries()) {
    if (OPEN.includes(names[i]!)) continue;
    const plain = url.replace(/:\w+/g, 'x');
    // Each from another address, or the limit on password checks would answer first. The router reads %61 as "a".
    for (const typed of [plain, plain.replace('/api', '/%61pi')]) {
      const res = await s.app.inject({ method: method as 'GET', url: typed, headers: { 'x-duewright': '1', 'x-forwarded-for': `203.0.113.${i}` } });
      expect(res.statusCode, `${method} ${typed}`).toBe(401);
    }
  }
  await s.close();
});
