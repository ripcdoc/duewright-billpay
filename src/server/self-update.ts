import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** `waiting` means the server has not picked the request up yet. */
export type SelfUpdate = { last: { version: string; state: 'waiting' | 'running' | 'done' | 'failed'; at: string } | null };

const STATES = ['running', 'done', 'failed'];
/** A request or update this old is not going to finish. */
const STALE_MS = 30 * 60_000;

/**
 * The Update button. The app never downloads or installs anything: it leaves a version number in a folder,
 * and a program outside the app does the work. Without that folder, there is no button.
 */
export function selfUpdater(folder: string) {
  const [request, result] = [join(folder, 'request'), join(folder, 'result')];
  const status = (): SelfUpdate | null => {
    if (!existsSync(folder)) return null;
    try {
      if (existsSync(request)) return { last: { version: readFileSync(request, 'utf8').trim(), state: 'waiting', at: statSync(request).mtime.toISOString() } };
      const last = JSON.parse(readFileSync(result, 'utf8')) as NonNullable<SelfUpdate['last']>;
      return { last: STATES.includes(last.state) && !Number.isNaN(Date.parse(last.at)) ? last : null };
    } catch {
      // Nothing was asked for yet, or the file is being replaced right now.
      return { last: null };
    }
  };
  return {
    status,
    isBusy(now = Date.now()): boolean {
      const last = status()?.last;
      return last != null && (last.state === 'waiting' || last.state === 'running') && now - Date.parse(last.at) < STALE_MS;
    },
    ask(version: string): void {
      // Renamed into place, so the other program never reads half a file.
      writeFileSync(`${request}.new`, `${version}\n`, { mode: 0o600 });
      renameSync(`${request}.new`, request);
    },
  };
}
