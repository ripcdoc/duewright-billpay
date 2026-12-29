import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/server/app.ts';
import { openDatabase } from '../src/server/db.ts';
import { selfUpdater } from '../src/server/self-update.ts';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'duewright-')); });
afterEach(() => rmSync(home, { recursive: true }));

describe('the Update button', () => {
  const start = async (newer: string | null, practice = false) => {
    const db = openDatabase(join(home, 'duewright.db'));
    const app = buildApp(db, { backupFolder: join(home, 'backups'), version: '1.0.0', update: () => ({ checkedAt: null, newer }), selfUpdate: selfUpdater(join(home, 'update')) });
    const setup = await app.inject({ method: 'POST', url: '/api/setup', headers: { 'x-duewright': '1' }, payload: { name: 'Alex', password: 'correct horse' } });
    const cookie = String(setup.headers['set-cookie']).split(';')[0]!;
    const ask = (version: string, headers: Record<string, string> = { cookie }) => app.inject({ method: 'POST', url: '/api/update', headers: { 'x-duewright': '1', ...headers }, payload: { version } });
    return { app, db, ask, cookie, state: setup.json(), practice };
  };

  it('is not there until the server is set up for it', async () => {
    const { state, ask, app, db } = await start('1.1.0');
    expect(state.selfUpdate).toBeNull();
    expect((await ask('1.1.0')).statusCode).toBe(400);
    await app.close();
    db.close();
  });

  it('leaves only the version the app found by itself, once, after a backup', async () => {
    mkdirSync(join(home, 'update'));
    const { ask, app, db, cookie } = await start('1.1.0');
    const request = join(home, 'update', 'request');
    expect((await ask('1.1.0', {})).statusCode).toBe(401);
    for (const other of ['1.2.0', '0.9.0', '1.1.0; touch x', '../1.1.0']) expect((await ask(other)).statusCode, other).toBe(400);
    await app.inject({ method: 'POST', url: '/api/practice/start', headers: { 'x-duewright': '1', cookie } });
    expect((await ask('1.1.0', { cookie, 'x-duewright-practice': '1' })).statusCode).toBe(400);
    expect(existsSync(request)).toBe(false);

    expect((await ask('1.1.0')).json().selfUpdate.last).toMatchObject({ version: '1.1.0', state: 'waiting' });
    expect(readFileSync(request, 'utf8')).toBe('1.1.0\n');
    expect(readdirSync(join(home, 'backups')).some((f) => f.startsWith('before-update-'))).toBe(true);
    expect((await ask('1.1.0')).json().message).toContain('already running');
    await app.close();
    db.close();
  });

  it('reads how it went, and ignores a broken answer', () => {
    const folder = join(home, 'update');
    mkdirSync(folder);
    const updater = selfUpdater(folder);
    expect(updater.status()).toEqual({ last: null });
    const at = '2030-01-01T00:00:00Z';
    writeFileSync(join(folder, 'result'), JSON.stringify({ version: '1.1.0', state: 'running', at }));
    expect(updater.isBusy(Date.parse(at) + 60_000)).toBe(true);
    // After half an hour it can be tried again.
    expect(updater.isBusy(Date.parse(at) + 31 * 60_000)).toBe(false);
    writeFileSync(join(folder, 'result'), '{"version"');
    expect(updater.status()).toEqual({ last: null });
  });
});

/** The real script, with stand-ins for the download, the build and the service. */
describe('the update script', () => {
  const at = (...path: string[]) => join(home, ...path);
  const stub = (name: string, text: string) => { writeFileSync(at('bin', name), `#!/bin/bash\n${text}\n`); chmodSync(at('bin', name), 0o755); };
  const version = () => JSON.parse(readFileSync(at('duewright', 'package.json'), 'utf8')).version;
  const result = () => JSON.parse(readFileSync(at('duewright-data', 'update', 'result'), 'utf8'));
  const run = (...args: string[]) => {
    const { status, stdout } = spawnSync('bash', [at('update-duewright'), ...args], { env: { HOME: home, PATH: `${at('bin')}:${process.env.PATH}` }, encoding: 'utf8' });
    return { status, stdout };
  };
  const request = (text: string) => { writeFileSync(at('duewright-data', 'update', 'request'), text); return run('--requested'); };

  /** What the download holds. */
  const release = (over: object = {}) => {
    mkdirSync(at('release', 'duewright-1.1.0'), { recursive: true });
    writeFileSync(at('release', 'duewright-1.1.0', 'package.json'), JSON.stringify({ version: '1.1.0', ...over }));
    execFileSync('tar', ['-czf', at('release.tar.gz'), '-C', at('release'), 'duewright-1.1.0']);
  };
  beforeEach(() => {
    for (const folder of ['bin', 'duewright', 'duewright-data/update']) mkdirSync(at(folder), { recursive: true });
    cpSync('scripts/without-docker/update-duewright', at('update-duewright'));
    writeFileSync(at('duewright', 'package.json'), '{"version":"1.0.0"}');
    writeFileSync(at('duewright-data', 'duewright.db'), 'records');
    writeFileSync(at('running'), '1.0.0');
    stub('id', 'echo 1000');
    stub('sleep', 'exit 0');
    stub('npm', `[ "$1" != run ] || ! grep -q unbuildable package.json`);
    // A new version changes the database when it starts, and a broken one stops after that.
    stub('systemctl', `case "$2" in
      stop) mv "$HOME/running" "$HOME/stopped" 2>/dev/null ;;
      start) grep -q '1.1.0' duewright/package.json && echo upgraded >> duewright-data/duewright.db
        grep -q broken duewright/package.json || cp duewright/package.json "$HOME/running" ;;
    esac; exit 0`);
    stub('curl', `for a in "$@"; do case "$a" in
      */healthz) [ -f "$HOME/running" ]; exit $? ;;
      */v1.1.0.tar.gz) cp "$HOME/release.tar.gz" "$3"; exit $? ;;
    esac; done; exit 22`);
    release();
  });

  it('installs a requested version, and keeps the old one with its data', () => {
    expect(request('1.1.0\n').stdout).toContain('Done. Duewright 1.1.0 is running.');
    expect(version()).toBe('1.1.0');
    expect(result()).toMatchObject({ version: '1.1.0', state: 'done' });
    expect(existsSync(at('duewright-data', 'update', 'request'))).toBe(false);
    const kept = at('duewright-updates', readdirSync(at('duewright-updates')).find((f) => f.endsWith('-to-1.1.0'))!);
    expect(readFileSync(join(kept, 'old-data', 'duewright.db'), 'utf8')).toBe('records');
    expect(JSON.parse(readFileSync(join(kept, 'old', 'package.json'), 'utf8')).version).toBe('1.0.0');
  });
  it('clears out older updates after one that worked, and never after one that failed', () => {
    const name = (days: number) => `${new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)}-120000-to-0.${days}.0`;
    const all = [name(5), name(10), name(20), name(100), name(200)];
    const others = ['mine', '2020-01-01-notes', '2020-01-01-120000-to-0.1.0-copy'];
    for (const folder of [...all, ...others]) {
      mkdirSync(at('duewright-updates', folder, 'old'), { recursive: true });
      mkdirSync(at('duewright-updates', folder, 'old-data'));
      writeFileSync(at('duewright-updates', folder, 'old-data', 'duewright.db'), folder);
    }
    const has = (folder: string, part: string) => existsSync(at('duewright-updates', folder, part));
    release({ broken: true });
    expect(request('1.1.0\n').status).toBe(1);
    expect(all.every((f) => has(f, 'old') && has(f, 'old-data'))).toBe(true);
    rmSync(at('duewright-updates', readdirSync(at('duewright-updates')).find((f) => f.endsWith('-to-1.1.0'))!), { recursive: true });

    release();
    expect(request('1.1.0\n').status).toBe(0);
    // With the update just made, these are the newest three.
    for (const f of [name(5), name(10)]) expect(has(f, 'old') && has(f, 'old-data'), f).toBe(true);
    expect([has(name(20), 'old'), has(name(20), 'old-data')]).toEqual([false, true]);
    for (const f of [name(100), name(200)]) expect(existsSync(at('duewright-updates', f)), f).toBe(false);
    for (const f of others) expect(has(f, 'old'), f).toBe(true);
  });
  it('puts the old version and its data back when the new one does not start', () => {
    release({ broken: true });
    expect(request('1.1.0\n')).toMatchObject({ status: 1, stdout: expect.stringContaining('The old version is running again') });
    expect(version()).toBe('1.0.0');
    expect(readFileSync(at('duewright-data', 'duewright.db'), 'utf8')).toBe('records');
    expect(existsSync(at('running'))).toBe(true);
    expect(result().state).toBe('failed');
  });
  it('changes nothing when the download or the build fails', () => {
    release({ unbuildable: true });
    for (const wanted of ['1.1.0', '1.3.0']) {
      expect(request(wanted)).toMatchObject({ status: 1, stdout: expect.stringContaining('Nothing was changed') });
      expect(result()).toMatchObject({ version: wanted, state: 'failed' });
    }
    expect([version(), readFileSync(at('running'), 'utf8')]).toEqual(['1.0.0', '1.0.0']);
  });
  it('starts the old version again when the data cannot be copied', () => {
    stub('cp', `case "$*" in *old-data*) exit 1 ;; esac; exec /bin/cp "$@"`);
    expect(request('1.1.0\n').status).toBe(1);
    expect([version(), existsSync(at('running')), readFileSync(at('duewright-data', 'duewright.db'), 'utf8')]).toEqual(['1.0.0', true, 'records']);
  });
  it('does not start an empty Duewright when the data cannot be put back', () => {
    release({ broken: true });
    stub('cp', `case "$*" in *old-data/duewright.db*) echo half > "\${@: -1}/duewright.db"; exit 1 ;; esac; exec /bin/cp "$@"`);
    const { status, stdout } = request('1.1.0\n');
    expect(status).toBe(1);
    expect(stdout).toContain('could not be put back');
    expect(stdout).not.toContain('running again');
    expect([version(), existsSync(at('running')), result().state]).toEqual(['1.0.0', false, 'failed']);
    // Something is there, so a restart of the server cannot begin with an empty one either. The records are safe.
    expect(readFileSync(at('duewright-data', 'duewright.db'), 'utf8')).toContain('upgraded');
    const kept = at('duewright-updates', readdirSync(at('duewright-updates')).find((f) => f.endsWith('-to-1.1.0'))!);
    expect(readFileSync(join(kept, 'old-data', 'duewright.db'), 'utf8')).toBe('records');
  });
  it('refuses anything that is not a newer version number', () => {
    for (const text of ['1.0.0', '0.9.0', '$(touch hacked)', '1.1.0;touch hacked', '../../x', '']) expect(request(text).status, text).toBe(1);
    expect(existsSync(at('hacked'))).toBe(false);
    expect(existsSync(at('duewright-updates'))).toBe(false);
  });
});
