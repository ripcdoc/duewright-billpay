import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildApp } from './app.ts';
import { timeZoneOf } from './store.ts';
import { nightlyBackup } from './backup.ts';
import { openDatabase } from './db.ts';
import { emailReminders, emailTargetFrom } from './email.ts';
import { pushTargetFrom, sendReminders } from './push.ts';
import { selfUpdater } from './self-update.ts';
import { updateChecker } from './updates.ts';

const dataDir = resolve(process.env.DUEWRIGHT_DATA_DIR ?? 'data');
const webFolder = resolve(process.env.DUEWRIGHT_WEB_DIR ?? 'dist/web');
const host = process.env.DUEWRIGHT_HOST ?? '127.0.0.1';
const port = Number(process.env.DUEWRIGHT_PORT ?? 8080);
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

const pushTarget = pushTargetFrom(process.env);
const emailTarget = emailTargetFrom(process.env);
const updates = process.env.DUEWRIGHT_UPDATE_CHECK === 'off' ? null : updateChecker(version);

const db = openDatabase(join(dataDir, 'duewright.db'));
const backupFolder = join(dataDir, 'backups');
const app = buildApp(db, { backupFolder, version, selfUpdate: selfUpdater(join(dataDir, 'update')), ...(updates && { update: updates.status }), ...(existsSync(webFolder) && { webFolder }) });

function backUp() {
  try {
    nightlyBackup(db, backupFolder, timeZoneOf(db));
  } catch (error) {
    console.error('Nightly backup failed', error);
  }
}
function hourly() {
  backUp();
  void updates?.check();
  if (emailTarget) emailReminders(db, emailTarget).catch((error) => console.error('Email reminders were not sent. Trying again in an hour.', error));
  if (pushTarget) sendReminders(db, pushTarget).catch((error) => console.error('Phone reminders were not sent. Trying again in an hour.', error));
}
hourly();
// Checked hourly, so the first check after midnight makes the new day's copy.
const timer = setInterval(hourly, 3_600_000);

const STOP_GRACE_MS = 3_000;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(timer);
    // Requests get a moment to finish. A browser's unused spare connection would otherwise hold this up for a minute.
    const force = setTimeout(() => app.server.closeAllConnections(), STOP_GRACE_MS);
    await app.close();
    clearTimeout(force);
    db.close();
  });
}

// Last, so that whoever waits for this line can already stop the server cleanly.
console.log(`Duewright is listening on ${await app.listen({ host, port })}`);
