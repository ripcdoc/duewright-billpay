import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { resetPassword } from './auth.ts';
import { openDatabase } from './db.ts';
import { UserError } from './errors.ts';
import { audit } from './store.ts';

/** Run on the server by someone who can already reach the machine. It is safe while the app is running. */
const file = join(resolve(process.env.DUEWRIGHT_DATA_DIR ?? 'data'), 'duewright.db');
const name = process.argv.slice(2).join(' ').trim();
try {
  if (!existsSync(file)) throw new UserError(`There is no Duewright database at ${file}`);
  const db = openDatabase(file);
  try {
    const { person, password, hadTwoStep } = await resetPassword(db, name);
    audit(db, null, 'account', `The password of ${person.name} was reset on the server${hadTwoStep ? ', and their two-factor sign-in was turned off' : ''}`);
    console.log(`New password for ${person.name}: ${password}\nSign in with it, then choose your own under Settings. ${person.name} is now signed out everywhere.${hadTwoStep ? ' Two-factor sign-in was turned off. Turn it on again under Settings.' : ''}`);
  } finally {
    db.close();
  }
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
