import { emailTargetFrom, mailerFor } from './email.ts';

/** Run on the server to check the email settings without waiting for a reminder. */
try {
  const target = emailTargetFrom(process.env);
  if (!target) throw new Error('Email is off. Set DUEWRIGHT_EMAIL_HOST, DUEWRIGHT_EMAIL_FROM and DUEWRIGHT_EMAIL_TO first.');
  await mailerFor(target)({ from: target.from, to: target.to, subject: 'Duewright: test message', text: 'Email reminders are set up. Bill reminders will arrive like this one.\n' });
  console.log('Sent. Check the inbox, and the spam folder.');
} catch (error) {
  console.error(`Not sent. ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
