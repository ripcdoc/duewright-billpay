import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db.ts';
import { emailReminders, mailerFor, TEST_MESSAGE } from './email.ts';
import type { EmailTarget, Mailer } from './email.ts';
import { UserError } from './errors.ts';

/** What the screen may know. The mail password is never part of it. */
export type EmailView = {
  /** Where the settings in use come from. Null while email is off. */
  source: 'app' | 'server' | null;
  /** Set when the server has settings of its own, whether or not they are in use. */
  hasServerSettings: boolean;
  host: string; port: number; user: string; from: string; to: string[];
  problem: string | null;
};
/** `mailPassword` is null to keep the one already saved. */
export type EmailInput = { host: string; port: number; user: string; from: string; to: string[]; mailPassword: string | null };
type Saved = { off: true } | (EmailTarget & { off?: false });

/** The ports mail providers use for sending. Any other would let this be used to knock on other services. */
export const MAIL_PORTS = [587, 465, 2525];
const SENDS = 10;
const SENDS_MS = 10 * 60_000;

/** Says what went wrong in plain words. The mail server's own answer is left out, as nobody can say what it holds. */
export function explain(error: unknown): string {
  const { code, message = '' } = (error ?? {}) as { code?: string; message?: string };
  if (/certificate|altname|self.signed/i.test(message)) return 'The mail server could not prove who it is, so nothing was sent to it. Check the server name with your mail provider.';
  switch (code) {
    case 'EAUTH': return 'The mail server did not accept the sign-in. Check the email address, and use an app password, not your usual one.';
    case 'EDNS': return 'No mail server was found with that name. Check its spelling.';
    case 'ETLS': return 'The mail server did not offer a secure connection, so nothing was sent. Try the other port, or ask your mail provider.';
    case 'EENVELOPE': return 'The mail server accepted the sign-in, but refused one of the addresses. Check who it comes from and who gets it.';
    case 'EMESSAGE': return 'The mail server accepted the sign-in, but refused the message. Your mail provider can say why.';
    case 'ETIMEDOUT': case 'ESOCKET': case 'ECONNECTION':
      return 'The mail server could not be reached. Check its name and port. Some internet and hosting companies block outgoing mail, so if both are right, ask whoever looks after the server.';
    default: return 'The message could not be sent. Try again in a few minutes.';
  }
}

/** The mail server can take a message for some addresses and refuse the others. Only a refusal of all of them is an error. */
function refusedBy(answer: unknown, { to }: EmailTarget): string[] {
  const rejected = (answer as { rejected?: unknown } | undefined)?.rejected;
  if (!Array.isArray(rejected) || rejected.length === 0) return [];
  const named = to.filter((address) => rejected.includes(address));
  return named.length ? named : to;
}

/** For the server's log: codes only, never an address, a password or what the mail server said. */
export function forLog(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as { code?: string; responseCode?: number };
  return `${explain(error)} (${[code, responseCode].filter(Boolean).join(' ') || 'no code'})`;
}

/**
 * The settings typed in the app, in a file of their own beside the database. They hold a real password,
 * so they stay out of the database: that way no backup, download or practice copy can include them.
 * Once something is chosen in the app, it wins over the server's own settings.
 */
export function emailSettings(folder: string, server: EmailTarget | null, mailer: (target: EmailTarget) => Mailer = mailerFor) {
  const file = join(folder, 'email.json');
  let problem: string | null = null;
  let sends: number[] = [];

  const saved = (): Saved | null => {
    if (!existsSync(file)) return null;
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as Saved;
      if (data.off || (data.host && data.from && Array.isArray(data.to))) return data;
    } catch {
      // Handled below. The parser's message could quote the file.
    }
    console.error('The email settings file could not be read, so email is off. Set it up again in the app.');
    return { off: true };
  };
  const target = (): EmailTarget | null => {
    const mine = saved();
    return mine ? (mine.off ? null : mine) : server;
  };
  const write = (data: Saved) => {
    // Renamed into place, so it is never half written. Removed first, so the permissions are always the ones set here.
    rmSync(`${file}.new`, { force: true });
    writeFileSync(`${file}.new`, JSON.stringify(data), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  };
  async function sendTest(to: EmailTarget): Promise<void> {
    const now = Date.now();
    sends = sends.filter((at) => at > now - SENDS_MS);
    if (sends.length >= SENDS) throw new UserError('Too many test messages. Wait 10 minutes, then try again.', 429);
    sends.push(now);
    let refused: string[];
    try {
      refused = refusedBy(await mailer(to)({ from: to.from, to: to.to, ...TEST_MESSAGE }), to);
    } catch (error) {
      console.error(`The test email was not sent. ${forLog(error)}`);
      throw new UserError(explain(error));
    }
    if (refused.length) throw new UserError('The mail server refused one of the addresses that should get the reminders. Check their spelling.');
  }

  return {
    target,
    status: () => ({ on: target() !== null, problem: target() ? problem : null }),
    view(): EmailView {
      const now = target();
      return {
        source: !now ? null : now === server ? 'server' : 'app', hasServerSettings: server !== null,
        host: now?.host ?? '', port: now?.port ?? 587, user: now?.user ?? '', from: now?.from ?? '', to: now?.to ?? [], problem: now ? problem : null,
      };
    },
    /** Sends a test with the new settings, and keeps them only if the mail server took it. */
    async save({ mailPassword, ...input }: EmailInput): Promise<void> {
      const old = saved();
      let password = mailPassword;
      if (password === null) {
        // Only for the same server and sign-in. Otherwise the saved password could be sent to a server of someone's choosing.
        if (!old || old.off || old.host !== input.host || old.user !== input.user) throw new UserError('Enter the app password for this mail account');
        password = old.password;
      }
      // Google shows its app passwords in groups of four, and people copy the spaces.
      if (input.host === 'smtp.gmail.com') password = password!.replace(/\s/g, '');
      const next: EmailTarget = { ...input, password };
      await sendTest(next);
      write(next);
      problem = null;
    },
    async test(): Promise<void> {
      const now = target();
      if (!now) throw new UserError('Email reminders are off');
      await sendTest(now);
      problem = null;
    },
    /** Off wins over the server's own settings too, until someone asks for those again. */
    turnOff() {
      if (server) write({ off: true });
      else rmSync(file, { force: true });
      problem = null;
    },
    useServerSettings() {
      if (!server) throw new UserError('The server has no email settings of its own');
      rmSync(file, { force: true });
      problem = null;
    },
    /** Sends what is new. A failure is kept for the screen, because most people never see the server's log. */
    async remind(db: Db, now = new Date()): Promise<void> {
      const to = target();
      if (!to) return;
      try {
        const send = mailer(to);
        let refused: string[] = [];
        const count = await emailReminders(db, to, now, async (message) => { refused = refusedBy(await send(message), to); });
        // Nothing to send proves nothing, so an earlier problem stays until a message gets through.
        if (count === 0) return;
        // Not sent again: the others already have it.
        problem = refused.length ? `The mail server refused an address, so ${refused.join(' and ')} did not get the last reminder. Check the spelling, or ask that person's mail provider.` : null;
        if (refused.length) console.error('Email reminders were sent, but the mail server refused one of the addresses.');
      } catch (error) {
        problem = `${explain(error)} Duewright tries again every hour.`;
        console.error(`Email reminders were not sent. Trying again in an hour. ${forLog(error)}`);
      }
    },
  };
}
