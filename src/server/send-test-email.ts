import { resolve } from 'node:path';
import { emailSettings, forLog } from './email-settings.ts';
import { emailTargetFrom, mailerFor, TEST_MESSAGE } from './email.ts';

/** Run on the server to check the email settings in use, without waiting for a reminder. The app has a button that does the same. */
const target = emailSettings(resolve(process.env.DUEWRIGHT_DATA_DIR ?? 'data'), emailTargetFrom(process.env)).target();
if (!target) {
  console.error('Not sent. Email is off. Set it up in the app, under Settings.');
  process.exitCode = 1;
} else {
  try {
    await mailerFor(target)({ from: target.from, to: target.to, ...TEST_MESSAGE });
    console.log('Sent. Check the inbox, and the spam folder.');
  } catch (error) {
    console.error(`Not sent. ${forLog(error)}`);
    process.exitCode = 1;
  }
}
