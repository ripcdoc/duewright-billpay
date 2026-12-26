import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('stops promptly while a browser holds a connection it has not used', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'duewright-stop-'));
  const server = spawn(process.execPath, ['src/server/main.ts'], {
    env: { ...process.env, DUEWRIGHT_DATA_DIR: folder, DUEWRIGHT_PORT: '18471' }, stdio: ['ignore', 'pipe', 'ignore'],
  });
  await once(server.stdout, 'data');
  // Browsers open spare connections like this one, to be ready for the next request.
  const spare = connect(18471, '127.0.0.1');
  spare.on('error', () => {});
  await once(spare, 'connect');
  try {
    const asked = Date.now();
    server.kill();
    const [code] = await Promise.race([once(server, 'exit'), new Promise<['still running']>((done) => setTimeout(done, 8_000, ['still running']))]);
    expect(code).toBe(0);
    expect(Date.now() - asked).toBeLessThan(6_000);
  } finally {
    spare.destroy();
    server.kill('SIGKILL');
    rmSync(folder, { recursive: true });
  }
}, 20_000);
