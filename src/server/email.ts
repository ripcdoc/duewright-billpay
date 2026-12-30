import { domainToASCII } from 'node:url';
import { createTransport } from 'nodemailer';
import type { Db } from './db.ts';
import { sendNew } from './push.ts';

/** Where to send reminders by email. This reads the server's own settings. Most people use the app's instead: see email-settings.ts. */
export type EmailTarget = { host: string; port: number; user: string | null; password: string | null; from: string; to: string[] };
export type Message = { from: string; to: string[]; subject: string; text: string };
export type Mailer = (message: Message) => Promise<unknown>;

export function emailTargetFrom(env: Record<string, string | undefined>): EmailTarget | null {
  const { DUEWRIGHT_EMAIL_HOST: host, DUEWRIGHT_EMAIL_FROM: from, DUEWRIGHT_EMAIL_USER: user, DUEWRIGHT_EMAIL_PASSWORD: password } = env;
  const to = (env.DUEWRIGHT_EMAIL_TO ?? '').split(',').map((a) => a.trim()).filter(Boolean);
  if (!host && !from && to.length === 0) return null;
  if (!host || !from || to.length === 0) throw new Error('Set DUEWRIGHT_EMAIL_HOST, DUEWRIGHT_EMAIL_FROM and DUEWRIGHT_EMAIL_TO, or none of them');
  if (!user !== !password) throw new Error('Set both DUEWRIGHT_EMAIL_USER and DUEWRIGHT_EMAIL_PASSWORD, or neither');
  const port = Number(env.DUEWRIGHT_EMAIL_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('DUEWRIGHT_EMAIL_PORT must be a port number, such as 587');
  return { host, port, user: user || null, password: password || null, from, to };
}

/** The From line, with a name unless the server's settings already give one, and the domain to greet the mail server with. */
export function senderOf(from: string) {
  const domain = domainToASCII(/@([^@\s<>]+)>?\s*$/.exec(from)?.[1] ?? '');
  return { from: /^[^\s<>]+$/.test(from) ? { name: 'Duewright', address: from } : from, domain: domain.includes('.') ? domain : null };
}

export function mailerFor(target: EmailTarget): Mailer {
  // A mail server on this machine often has no certificate, and nothing crosses a network to reach it.
  const local = ['localhost', '127.0.0.1', '::1'].includes(target.host);
  const { from, domain } = senderOf(target.from);
  const transport = createTransport({
    // Without this, the greeting is [127.0.0.1], as the machine or container rarely has a full name of its own.
    ...(domain && { name: domain }),
    host: target.host, port: target.port, secure: target.port === 465, requireTLS: !local, ignoreTLS: local,
    ...(target.user && { auth: { user: target.user, pass: target.password! } }),
    dnsTimeout: 10_000, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
  return (message) => transport.sendMail({ ...message, from, headers: { 'Auto-Submitted': 'auto-generated' } });
}

const WHY = 'You get this because email reminders are on in Duewright. To change or stop them, open Duewright and go to Settings, Reminders by email.';
export const TEST_MESSAGE = { subject: 'Duewright: test message', text: `Email reminders are set up. Bill reminders will arrive like this one.\n\n${WHY}\n` };

/** Emails every reminder that has not been emailed yet, as one message. Returns how many it held. */
export const emailReminders = (db: Db, target: EmailTarget, now = new Date(), send = mailerFor(target)): Promise<number> =>
  sendNew(db, 'emails_sent', now, (title, lines) =>
    send({ from: target.from, to: target.to, subject: `Duewright: ${title.toLowerCase()}`, text: `${lines.join('\n')}\n\nOpen Duewright to pay or put off a reminder.\n\n${WHY}\n` }));
