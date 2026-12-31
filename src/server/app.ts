import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { calendarEvents, isCalendarKey, newCalendarKey, stopCalendar, toIcs } from './calendar.ts';
import { isBillList, readLegacy } from '../import/legacy.ts';
import {
  assertDate, assertSchedule, assertSession, assignDifference, cardDuePaid, dateInMonth, describePaydays, effectivePlan, formatMoney, heldFor, isFrequent, isRepeating, isWeekly, markPaidOutside, monthOf, reconcile, resumePaying,
  retireBill, setNotPaying, sum, taskDone,
} from '../money/index.ts';
import type { CardOrder, NotPaying, PlanSettings, SeveralPaydays } from '../money/index.ts';
import { assertAccount, confirmPassword, deviceOwner, endLogin, hashPassword, newDevice, personFor, signIn, startLogin, turnOffAccount } from './auth.ts';
import type { Person } from './auth.ts';
import { createBackup, exportData, isBackupLate, lastBackup, restoreData, stamp } from './backup.ts';
import type { Export } from './backup.ts';
import { fixPayment, readPayments, removePayment } from './corrections.ts';
import type { FixInput } from './corrections.ts';
import type { Db } from './db.ts';
import { orUserError, UserError } from './errors.ts';
import { commitImport } from './import.ts';
import type { ImportChoice } from './import.ts';
import { practiceRooms } from './practice.ts';
import { readMonths, readReport } from './report.ts';
import { addSampleData, removeSampleData } from './sample.ts';
import {
  addFromEmergency, agreePlan, cancelSession, finishSession, oneOff, pay, saveStep, skip, startSession, transfer, undo,
} from './session.ts';
import type { AgreeInput, OneOffInput, PayInput, ProgressInput } from './session.ts';
import {
  audit, billAccount, changeBillAccount, chooseRefill, getSetting, holdFundIn, moveBetweenAccounts, moveFundMoney, readAccounts, readBills, readCards, readFunds, readPrices, readState, readTasks, readTransfers, recordTransfer, refreshCardDue, saveFundBalances, scheduleOf, checkingEntered, setCleared, setSetting, snooze, takeFromFund, todayFor, writeBill,
} from './store.ts';
import type { AccountType, BillInput, CardRecord, SavingsMove } from './store.ts';
import { hasTwoStep, newSecret, turnOff, turnOn } from './two-step.ts';
import { MAIL_PORTS } from './email-settings.ts';
import type { EmailInput, emailSettings } from './email-settings.ts';
import type { selfUpdater } from './self-update.ts';
import type { UpdateStatus } from './updates.ts';

export type AppOptions = {
  backupFolder: string; version: string; webFolder?: string;
  /** Left out when looking for updates is turned off. */
  update?: () => UpdateStatus;
  selfUpdate?: ReturnType<typeof selfUpdater>;
  /** Left out in the practice copy, which never sends anything. */
  email?: ReturnType<typeof emailSettings>;
  /** Set for the throwaway copy used when practicing. */
  practice?: boolean;
};

const COOKIE = 'duewright';
const DEVICE_COOKIE = 'duewright-device';
const DEVICE_SECONDS = 400 * 86_400;
const BIG_FILE = 25 * 1024 * 1024;
/** Open screens report in every 45 seconds, so two missed reports mean it was closed. */
const STILL_OPEN_MS = 100_000;

// Building blocks for request checks.
const words = (max = 200) => ({ type: 'string', minLength: 1, maxLength: max, pattern: '\\S' });
const orNull = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });
const money = { type: 'integer', minimum: 0, maximum: 100_000_000_00 };
const oneOf = (...values: string[]) => ({ type: 'string', enum: values });
const flag = { type: 'boolean' };
const dueDay = { type: 'integer', minimum: 1, maximum: 31 };
const lastFour = orNull({ type: 'string', pattern: '^[0-9]{4}$' });
const exactly = (properties: Record<string, object>, optional: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, required: Object.keys(properties).filter((k) => !optional.includes(k)),
});
const body = (properties: Record<string, object>, optional: string[] = []) => ({ schema: { body: exactly(properties, optional) } });

const planFields = {
  livingCents: money, holidayCents: money, unexpectedCents: money, emergencyCents: money,
  extraCard: { anyOf: [exactly({ mode: oneOf('rest') }), exactly({ mode: oneOf('fixed'), cents: money })] },
};
const billBody = body({
  name: words(), category: orNull(words()), website: orNull({ type: 'string', maxLength: 500, pattern: '^https?://\\S+$' }), phone: orNull(words(50)),
  notes: orNull(words(5000)), autopay: flag, priority: oneOf('survival', 'required', 'flexible'),
  everyMonths: orNull({ type: 'integer', minimum: 1, maximum: 120 }), everyWeeks: orNull({ type: 'integer', enum: [1, 2] }),
  nextDue: orNull({ type: 'string' }), dueDay, expectedCents: money,
  amountIsEstimate: flag, balanceCents: orNull(money), paidFrom: oneOf('checking', 'savings', 'other'), saveAhead: flag, heldIn: orNull(words()),
  leadDays: { type: 'array', maxItems: 10, uniqueItems: true, items: { type: 'integer', minimum: 0, maximum: 365 } },
  consequence: orNull(oneOf('shutoff', 'taxClaim')), subscription: flag,
}, ['subscription', 'everyWeeks']);
const accountBody = body({ name: words(), type: oneOf('checking', 'vault', 'savings'), lastFour, ableFeatures: flag, paysBills: flag }, ['paysBills']);
const cardBody = body({
  name: words(), lastFour, website: billBody.schema.body.properties.website!, phone: orNull(words(50)), balanceCents: money, minimumCents: money,
  aprBasisPoints: orNull({ type: 'integer', minimum: 0, maximum: 10_000 }), dueDay: orNull(dueDay), limitCents: orNull(money),
}, ['limitCents']);
/** Your own password again, for what a phone left open must not be enough for. */
const ownPassword = { type: 'string', maxLength: 200 };
const nameAndPassword = body({ name: words(60), password: { type: 'string', minLength: 1, maxLength: 200 } });

type Named = { name: string; password: string };
type AccountInput = { name: string; type: AccountType; lastFour: string | null; ableFeatures: boolean; paysBills?: boolean };
type CardInput = {
  name: string; lastFour: string | null; website: string | null; phone: string | null;
  balanceCents: number; minimumCents: number; aprBasisPoints: number | null; dueDay: number | null; limitCents?: number | null;
};

const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const PASSWORD_ROUTES = new Set(['/api/setup', '/api/login', '/api/people', '/api/people/:id/turn-off', '/api/password', '/api/two-step/on', '/api/two-step/off', '/api/email', '/api/email/switch', '/api/export', '/api/restore']);
const PASSWORD_CHECKS_A_MINUTE = 20;
/** From everyone together who has not signed in on that device before. */
const PASSWORD_CHECKS_FROM_STRANGERS = 60;
/** Addresses that a web server on the same machine or network connects from. */
const NEARBY = /^(::1$|f[cd]|(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.))/;

export function buildApp(db: Db, options: AppOptions): FastifyInstance {
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false, removeAdditional: false } } });
  const changed = (who: Person) => {
    const last = lastBackup(options.backupFolder);
    return readState(db, who, {
      version: options.version, lastBackup: last, backupLate: isBackupLate(last), update: options.update?.() ?? null, selfUpdate: options.selfUpdate?.status() ?? null, email: options.email?.status() ?? null, practice: options.practice ?? false,
    });
  };
  const cookieOf = (req: FastifyRequest, name: string) => new RegExp(`(?:^|; )${name}=([\\w.-]+)`).exec(req.headers.cookie ?? '')?.[1];
  const tokenOf = (req: FastifyRequest) => cookieOf(req, COOKIE);
  /** The last address is the one our own web server added. Any before it could be made up by the sender. */
  const addressOf = (req: FastifyRequest) => {
    const peer = req.socket.remoteAddress ?? 'unknown';
    const last = NEARBY.test(peer) ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim() : '';
    return /^[\da-fA-F:.]{2,45}$/.test(last) ? last : peer;
  };
  const who = new WeakMap<FastifyRequest, Person>();
  const me = (req: FastifyRequest) => who.get(req)!;

  function setCookie(req: FastifyRequest, reply: FastifyReply, value: string, maxAge: number, name = COOKIE) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    reply.header('set-cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
  }

  /**
   * Checking or storing a password is slow on purpose, so only so many a minute are allowed, whatever name is given.
   * Strangers share a limit too. People who are signed in, or were before on this device, have their own, so strangers cannot use it up.
   */
  let passwordChecks: Array<{ at: number; by: string; known: boolean }> = [];
  const limitPasswordChecks = (req: FastifyRequest) => {
    const now = Date.now();
    passwordChecks = passwordChecks.filter((c) => c.at > now - 60_000);
    const token = tokenOf(req);
    const owner = (token && personFor(db, token)?.id) || deviceOwner(db, cookieOf(req, DEVICE_COOKIE) ?? null);
    const by = owner ? `person ${owner}` : addressOf(req);
    if (passwordChecks.filter((c) => c.by === by).length >= PASSWORD_CHECKS_A_MINUTE
      || (!owner && passwordChecks.filter((c) => !c.known).length >= PASSWORD_CHECKS_FROM_STRANGERS)) throw new UserError('Too many sign-in tries at once. Wait a minute, then try again.', 429);
    passwordChecks.push({ at: now, by, known: owner !== null });
  };

  /**
   * The route that will answer, not the address as it was typed: the router also reads /%61pi/ as /api/.
   * Every check on where a request goes must use this. The typed address only counts when no route matches.
   */
  const routeOf = (req: FastifyRequest) => req.routeOptions.url ?? req.url;
  const isApi = (req: FastifyRequest) => routeOf(req).startsWith('/api/') || req.url.startsWith('/api/');

  app.addHook('onRequest', async (req, reply) => {
    reply.headers(SECURITY_HEADERS);
    if (!isApi(req)) return;
    reply.header('cache-control', 'no-store');
    // Other sites cannot add this header, so they cannot make a signed-in browser change anything.
    if (req.method !== 'GET' && req.headers['x-duewright'] !== '1') throw new UserError('Request refused', 403);
    if (PASSWORD_ROUTES.has(routeOf(req))) limitPasswordChecks(req);
    if (['/api/status', '/api/setup', '/api/login'].includes(routeOf(req))) return;
    const token = tokenOf(req);
    const person = token && personFor(db, token);
    if (!person) throw new UserError('Please sign in', 401);
    who.set(req, person);
  });

  // ---- Practice
  const practice = practiceRooms(db, (copy) => buildApp(copy, { backupFolder: options.backupFolder, version: options.version, practice: true }));
  if (!options.practice) {
    app.addHook('preHandler', async (req, reply) => {
      if (!req.headers['x-duewright-practice'] || !isApi(req) || routeOf(req).startsWith('/api/practice')) return;
      const room = who.has(req) && practice.get(me(req).id);
      if (!room) throw new UserError('Practice has ended. Your real records are unchanged.', 410);
      if (!practice.allows(routeOf(req))) throw new UserError('This is not available while practicing');
      const { cookie = '' } = req.headers;
      const res = await room.inject({
        method: req.method as 'GET', url: req.url, headers: { cookie, 'x-duewright': '1' }, ...(req.body !== undefined && { payload: req.body as object }),
      });
      return reply.code(res.statusCode).type('application/json').send(res.payload);
    });
    app.post('/api/practice/start', async (req) => {
      practice.start(me(req).id);
      return JSON.parse((await practice.get(me(req).id)!.inject({ url: '/api/state', headers: { cookie: req.headers.cookie ?? '' } })).payload);
    });
    app.post('/api/practice/stop', (req) => {
      practice.stop(me(req).id);
      return changed(me(req));
    });
  }

  app.setErrorHandler((error: Error & { validation?: unknown; statusCode?: number }, _req, reply) => {
    if (error instanceof UserError) return reply.code(error.status).send({ message: error.message });
    if (error.validation) return reply.code(400).send({ message: `Please check this entry: ${error.message}` });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ message: error.message });
    // The stack only. Request contents could hold household figures.
    console.error(error.stack);
    return reply.code(500).send({ message: 'Something went wrong on the server. Nothing was changed.' });
  });

  app.get('/healthz', () => {
    db.prepare('SELECT count(*) FROM settings').get();
    return { status: 'ok' };
  });

  // ---- Signing in
  const isEmpty = () => (db.prepare('SELECT count(*) AS n FROM people WHERE password_hash IS NOT NULL').get() as { n: number }).n === 0;
  app.get('/api/status', () => ({ needsSetup: isEmpty() }));

  const logIn = (req: FastifyRequest, reply: FastifyReply, person: Person) => {
    const { token, maxAgeSeconds } = startLogin(db, person.id);
    setCookie(req, reply, token, maxAgeSeconds);
    const device = cookieOf(req, DEVICE_COOKIE) ?? null;
    setCookie(req, reply, deviceOwner(db, device) === person.id ? device! : newDevice(db, person.id), DEVICE_SECONDS, DEVICE_COOKIE);
    return changed(person);
  };
  /** Adds a person, or lets someone known only from old records sign in. */
  const addPerson = (name: string, hash: string): Person => db.transaction(() => {
    const found = db.prepare('SELECT id, name, password_hash FROM people WHERE lower(name) = lower(?)').get(name) as
      | (Person & { password_hash: string | null }) | undefined;
    if (found?.password_hash) throw new UserError('Someone with that name already has an account');
    const person = found ? { id: found.id, name: found.name } : { id: randomUUID(), name };
    db.prepare(`INSERT INTO people (id, name, password_hash, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET password_hash = excluded.password_hash`).run(person.id, person.name, hash, new Date().toISOString());
    return person;
  })();

  app.post<{ Body: Named }>('/api/setup', nameAndPassword, async (req, reply) => {
    if (!isEmpty()) throw new UserError('Duewright is already set up. Please sign in.', 409);
    const hash = await hashPassword(req.body.password);
    if (!isEmpty()) throw new UserError('Duewright is already set up. Please sign in.', 409);
    const person = addPerson(req.body.name.trim(), hash);
    audit(db, person, 'account', `${person.name} set up Duewright`);
    return logIn(req, reply, person);
  });
  app.post<{ Body: Named & { code?: string } }>('/api/login', body({ ...nameAndPassword.schema.body.properties, code: words(40) }, ['code']), async (req, reply) => {
    const person = await signIn(db, req.body.name, req.body.password, req.body.code, Date.now(), { address: addressOf(req), device: cookieOf(req, DEVICE_COOKIE) ?? null });
    return person ? logIn(req, reply, person) : { needsCode: true };
  });
  app.post('/api/logout', (req, reply) => {
    endLogin(db, tokenOf(req)!);
    setCookie(req, reply, '', 0);
    return { ok: true };
  });
  app.post<{ Body: Named & { current: string } }>('/api/people', body({ ...nameAndPassword.schema.body.properties, current: ownPassword }), async (req) => {
    await confirmPassword(db, me(req), req.body.current);
    const hash = await hashPassword(req.body.password);
    assertAccount(db, me(req));
    const person = addPerson(req.body.name.trim(), hash);
    audit(db, me(req), 'account', `Added an account for ${person.name}`);
    return changed(me(req));
  });
  app.post<{ Params: { id: string }; Body: { password: string } }>('/api/people/:id/turn-off', body({ password: ownPassword }), async (req) => {
    // So there is always someone left who can sign in.
    if (req.params.id === me(req).id) throw new UserError('You cannot turn off your own account. Someone else here can do it for you.');
    await confirmPassword(db, me(req), req.body.password);
    practice.stop(req.params.id);
    return change(req, (p) => audit(db, p, 'account', `Turned off the account of ${turnOffAccount(db, req.params.id).name}`));
  });
  app.post<{ Body: { current: string; next: string } }>('/api/password',
    body({ current: { type: 'string', maxLength: 200 }, next: { type: 'string', maxLength: 200 } }), async (req, reply) => {
      await confirmPassword(db, me(req), req.body.current);
      const hash = await hashPassword(req.body.next);
      assertAccount(db, me(req));
      db.prepare('UPDATE people SET password_hash = ? WHERE id = ?').run(hash, me(req).id);
      db.prepare('DELETE FROM login_sessions WHERE person_id = ?').run(me(req).id);
      audit(db, me(req), 'account', 'Changed their password');
      return logIn(req, reply, me(req));
    });

  // ---- The second step at sign-in
  app.post('/api/two-step/start', (req) => {
    const secret = newSecret();
    const account = encodeURIComponent(`Duewright:${me(req).name}`);
    return { secret, uri: `otpauth://totp/${account}?secret=${secret}&issuer=Duewright` };
  });
  app.post<{ Body: { password: string; secret: string; code: string } }>('/api/two-step/on', body({
    password: { type: 'string', maxLength: 200 }, secret: { type: 'string', pattern: '^[A-Z2-7]{32}$' }, code: words(40),
  }), async (req, reply) => {
    const person = me(req);
    await confirmPassword(db, person, req.body.password);
    if (hasTwoStep(db, person.id)) throw new UserError('Two-factor sign-in is already on', 409);
    const backupCodes = turnOn(db, person, req.body.secret, req.body.code);
    if (!backupCodes) throw new UserError('That code is not right. Use the newest one in your authenticator app, and check that your phone sets its time by itself.');
    // Anyone already signed in somewhere else did so without the second step.
    db.prepare('DELETE FROM login_sessions WHERE person_id = ?').run(person.id);
    audit(db, person, 'account', 'Turned on two-factor sign-in');
    return { backupCodes, state: logIn(req, reply, person) };
  });
  app.post<{ Body: { password: string; code: string } }>('/api/two-step/off', body({ password: { type: 'string', maxLength: 200 }, code: words(40) }), async (req) => {
    const person = me(req);
    await confirmPassword(db, person, req.body.password, req.body.code);
    turnOff(db, person.id);
    audit(db, person, 'account', 'Turned off two-factor sign-in');
    return changed(person);
  });

  // ---- Reading
  app.get('/api/state', (req) => changed(me(req)));
  app.get('/api/audit', () => db.prepare(`SELECT a.id, a.at, p.name AS who, a.action, a.detail FROM audit_log a
    LEFT JOIN people p ON p.id = a.person_id ORDER BY a.at DESC, a.id DESC LIMIT 500`).all());

  /** Runs one change as a unit, then returns the new state. */
  const change = <T>(req: FastifyRequest<any>, work: (person: Person) => T) => {
    const person = me(req);
    db.transaction(() => work(person))();
    return changed(person);
  };
  const need = <T extends { id: string }>(items: T[], id: string, what: string): T => {
    const item = items.find((i) => i.id === id);
    if (!item) throw new UserError(`That ${what} was not found`, 404);
    return item;
  };

  // ---- Settings, accounts and cards
  type SettingsInput = { billDay: number; timeZone: string; paydays?: SeveralPaydays | null; paycheckCents?: number | null };
  app.put<{ Body: SettingsInput }>('/api/settings', body({
    billDay: dueDay, timeZone: words(60), paycheckCents: orNull(money),
    paydays: orNull({ anyOf: [
      exactly({ days: { type: 'array', items: dueDay, minItems: 2, maxItems: 2 } }), exactly({ everyWeeks: { type: 'integer', enum: [1, 2] }, from: { type: 'string' } }),
    ] }),
  }, ['paydays', 'paycheckCents']), (req) =>
    change(req, (p) => {
      const { billDay, timeZone, paydays, paycheckCents } = req.body;
      try {
        new Intl.DateTimeFormat('en-US', { timeZone });
      } catch {
        throw new UserError('That time zone was not recognized');
      }
      if (paydays !== undefined) {
        if (paydays) orUserError(() => assertSchedule(paydays));
        const before = getSetting(db, 'paydays') ?? 'null';
        if (JSON.stringify(paydays) !== before) {
          // An open session has already worked out which bills belong to it.
          if (db.prepare("SELECT 1 FROM sessions WHERE status = 'active'").get()) throw new UserError('Finish the bill session that is open first. Then change the paydays.', 409);
          setSetting(db, 'paydays', JSON.stringify(paydays));
        }
      }
      if (paycheckCents !== undefined) setSetting(db, 'paycheckCents', JSON.stringify(paycheckCents));
      setSetting(db, 'billDay', String(billDay));
      setSetting(db, 'timeZone', timeZone);
      audit(db, p, 'settings', `Set ${paydays ? `paydays to ${describePaydays(paydays)}` : `bill day to ${billDay}`} and time zone to ${timeZone}`);
    }));

  app.post<{ Body: AccountInput }>('/api/accounts', accountBody, (req) => change(req, (p) => {
    const a = req.body;
    const id = randomUUID();
    changeBillAccount(db, () => {
      db.prepare('INSERT INTO accounts (id, name, type, last_four, able_features) VALUES (?, ?, ?, ?, ?)')
        .run(id, a.name.trim(), a.type, a.lastFour, Number(a.ableFeatures));
      return a.paysBills ? { choose: id } : {};
    });
    audit(db, p, 'account_added', `Added the account "${a.name.trim()}"`);
  }));
  app.put<{ Params: { id: string }; Body: AccountInput }>('/api/accounts/:id', accountBody, (req) => change(req, (p) => {
    const a = req.body;
    const old = need(readAccounts(db), req.params.id, 'account');
    if (a.type === 'savings' && readFunds(db).some((f) => f.kind === 'holiday' && f.accountId === old.id)) {
      throw new UserError('Holiday money is held in this account, so it cannot become the big-bill savings account');
    }
    changeBillAccount(db, () => {
      db.prepare('UPDATE accounts SET name = ?, type = ?, last_four = ?, able_features = ? WHERE id = ?')
        .run(a.name.trim(), a.type, a.lastFour, Number(a.ableFeatures), old.id);
      return a.paysBills ? { choose: old.id } : {};
    });
    audit(db, p, 'account_edited', `Edited the account "${a.name.trim()}"`);
  }));
  app.post<{ Params: { id: string } }>('/api/accounts/:id/pays-bills', (req) => change(req, (p) => {
    const account = need(readAccounts(db), req.params.id, 'account');
    if (account.type !== 'checking') throw new UserError('Choose a checking account');
    changeBillAccount(db, () => ({ choose: account.id }));
    audit(db, p, 'account_edited', `Bills are paid from "${account.name}"`);
  }));
  app.post<{ Params: { id: string }; Body: { moveTo: string | null; newBalanceCents: number | null } }>('/api/accounts/:id/close',
    body({ moveTo: orNull(words()), newBalanceCents: orNull(money) }), (req) => change(req, (p) => {
      const { moveTo, newBalanceCents } = req.body;
      const old = need(readAccounts(db), req.params.id, 'account');
      // An open session has already worked out what goes to which account.
      if (db.prepare("SELECT 1 FROM sessions WHERE status = 'active'").get()) throw new UserError('Finish or cancel the open bill session first');
      const held = heldFor(readFunds(db), readBills(db), old.id);
      if (moveTo === null) {
        if (held.length) throw new UserError('Choose where the savings in this account are held from now on');
      } else {
        const target = need(readAccounts(db), moveTo, 'account');
        if (target.id === old.id) throw new UserError('Choose a different account');
        if (newBalanceCents === null) throw new UserError(`Enter what "${target.name}" holds now`);
        if (held.length && target.type === 'checking') throw new UserError('Savings cannot be held in checking. Choose a savings or vault account.');
        for (const f of held) checkFund(f.kind, target.id);
        // Every label keeps its amount. Only where it is held changes.
        if (held.length) db.prepare('UPDATE funds SET account_id = ? WHERE account_id = ?').run(target.id, old.id);
        if (target.type === 'checking') checkingEntered(db, target.id);
        db.prepare('UPDATE accounts SET balance_cents = ?, balance_on = ? WHERE id = ?').run(newBalanceCents, todayFor(db), target.id);
        if (old.balanceCents > 0) recordTransfer(db, p, { from: old.id, to: target.id, cents: old.balanceCents, reason: `Closed ${old.name}` });
        audit(db, p, 'balance', `Entered ${formatMoney(newBalanceCents)} as the balance of "${target.name}", which was ${formatMoney(target.balanceCents)}`);
      }
      changeBillAccount(db, () => {
        const paidBills = old.id === billAccount(db)?.id;
        db.prepare('UPDATE accounts SET closed_on = ?, balance_cents = 0, balance_on = NULL WHERE id = ?').run(todayFor(db), old.id);
        // Its money went there, so the bills are paid from there now.
        return paidBills && moveTo !== null && readAccounts(db).some((a) => a.id === moveTo && a.type === 'checking') ? { choose: moveTo } : {};
      });
      audit(db, p, 'account_closed', `Closed the account "${old.name}", which held ${formatMoney(old.balanceCents)}`);
    }));
  app.post<{ Params: { id: string } }>('/api/accounts/:id/reopen', (req) => change(req, (p) => {
    const account = db.prepare('SELECT id, name FROM accounts WHERE id = ? AND closed_on IS NOT NULL').get(req.params.id) as { id: string; name: string } | undefined;
    // Pressed twice, or on two phones.
    if (!account) return;
    changeBillAccount(db, () => void db.prepare('UPDATE accounts SET closed_on = NULL WHERE id = ?').run(account.id));
    audit(db, p, 'account_reopened', `Opened the account "${account.name}" again`);
  }));

  app.post<{ Body: CardInput }>('/api/cards', cardBody, (req) => change(req, (p) => {
    saveCard(randomUUID(), req.body);
    audit(db, p, 'card_added', `Added the card "${req.body.name.trim()}"`);
  }));
  app.put<{ Params: { id: string }; Body: CardInput }>('/api/cards/:id', cardBody, (req) => change(req, (p) => {
    const old = need(readCards(db), req.params.id, 'card');
    saveCard(old.id, req.body, old);
    audit(db, p, 'card_edited', `Edited the card "${req.body.name.trim()}"`);
  }));
  function saveCard(id: string, c: CardInput, old?: CardRecord) {
    const values = [c.name.trim(), c.lastFour, c.website, c.phone, c.balanceCents, c.minimumCents, c.aprBasisPoints, c.dueDay, c.limitCents === undefined ? old?.limitCents ?? null : c.limitCents, id];
    db.prepare(!old
      ? `INSERT INTO cards (name, last_four, website, phone, balance_cents, minimum_cents, apr_basis_points, due_day, limit_cents, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      : `UPDATE cards SET name = ?, last_four = ?, website = ?, phone = ?, balance_cents = ?, minimum_cents = ?, apr_basis_points = ?, due_day = ?, limit_cents = ? WHERE id = ?`)
      .run(...values);
    // A new minimum is what is due from now on, so a part payment toward the old one no longer counts.
    if (old && old.minimumCents !== c.minimumCents) db.prepare('UPDATE cards SET part_paid_cents = 0 WHERE id = ?').run(id);
    refreshCardDue(db, id, old);
  }
  app.put<{ Body: { order: CardOrder } }>('/api/settings/card-order', body({ order: oneOf('apr', 'smallest') }), (req) => change(req, (p) => {
    setSetting(db, 'cardOrder', req.body.order);
    audit(db, p, 'settings', `Extra card money now goes to the ${req.body.order === 'apr' ? 'highest APR' : 'smallest balance'} first`);
  }));
  app.post('/api/cards/start-progress', (req) => change(req, (p) => {
    const cents = sum(readCards(db).filter((c) => c.endDate === null).map((c) => c.balanceCents));
    if (cents === 0) throw new UserError('Enter what is owed on your cards first');
    setSetting(db, 'cardDebtStart', JSON.stringify({ date: todayFor(db), cents }));
    audit(db, p, 'card_progress', `Began measuring card debt from ${formatMoney(cents)}`);
  }));
  app.post<{ Params: { id: string } }>('/api/cards/:id/already-paid', (req) => change(req, (p) => {
    const card = need(readCards(db), req.params.id, 'card');
    if (card.nextDue === null) throw new UserError('Enter the day this card is due first');
    db.prepare('UPDATE cards SET next_due = ?, part_paid_cents = 0 WHERE id = ?').run(cardDuePaid(card, todayFor(db)), card.id);
    audit(db, p, 'paid_outside', `Marked "${card.name}" as already paid for ${card.nextDue}`);
  }));
  app.post<{ Params: { id: string } }>('/api/cards/:id/retire', (req) => change(req, (p) => {
    const card = need(readCards(db), req.params.id, 'card');
    if (card.balanceCents > 0) throw new UserError('This card still has a balance. Set it to $0.00 first, or mark it Not paying.');
    db.prepare('UPDATE cards SET end_date = ? WHERE id = ?').run(todayFor(db), card.id);
    audit(db, p, 'card_retired', `Retired the card "${card.name}"`);
  }));

  // ---- Bills
  function checkBill(b: BillInput): BillInput {
    if (isWeekly(b) && b.everyMonths !== null) throw new UserError('Choose either weeks or months for how often this bill comes');
    if (b.nextDue !== null) {
      orUserError(() => assertDate(b.nextDue!));
      if (dateInMonth(monthOf(b.nextDue), b.dueDay) !== b.nextDue) throw new UserError('The next due date and the usual due day do not match');
    } else if (isRepeating(b)) throw new UserError('Enter the next due date');
    else if (b.balanceCents === null) throw new UserError('Enter a due date, or the balance if this is a debt with no due date');
    if (b.saveAhead) {
      if (isFrequent(b)) throw new UserError('Saving ahead is for bills that come less often than every month');
      if (b.nextDue === null) throw new UserError('Saving ahead needs a due date');
      if (b.heldIn === null || !readAccounts(db).some((a) => a.id === b.heldIn)) throw new UserError('Choose where the savings for this bill are held');
    }
    return { ...b, name: b.name.trim() };
  }
  app.post<{ Body: BillInput }>('/api/bills', billBody, (req) => change(req, (p) => {
    const b = checkBill(req.body);
    writeBill(db, p, null, b);
    audit(db, p, 'bill_added', `Added "${b.name}", expected ${formatMoney(b.expectedCents)}`);
  }));
  const savingsMove = oneOf('moved', 'already');
  const editedBill = body({ ...billBody.schema.body.properties, savingsMove }, ['subscription', 'everyWeeks', 'savingsMove']);
  app.put<{ Params: { id: string }; Body: BillInput & { savingsMove?: SavingsMove } }>('/api/bills/:id', editedBill, (req) => change(req, (p) => {
    const old = need(readBills(db), req.params.id, 'bill');
    const { savingsMove: move, ...input } = req.body;
    // A page left open since before the update does not know about weeks, and would make this a one-time bill.
    if (isWeekly(old) && input.everyWeeks === undefined) throw new UserError('Duewright was updated. Reload this page, then change the bill again.', 409);
    const b = checkBill(input);
    writeBill(db, p, old.id, b, move);
    const same = (key: keyof BillInput) => key === 'heldIn' || JSON.stringify(b[key]) === JSON.stringify(old[key as keyof typeof old]);
    const labels: Partial<Record<keyof BillInput, string>> = {
      expectedCents: `expected amount ${formatMoney(old.expectedCents)} to ${formatMoney(b.expectedCents)}`,
      nextDue: `next due ${old.nextDue ?? 'none'} to ${b.nextDue ?? 'none'}`, name: `name from "${old.name}"`,
      everyMonths: 'how often', everyWeeks: 'how often', dueDay: 'due day', saveAhead: 'save ahead', leadDays: 'reminders', paidFrom: 'paid from', amountIsEstimate: 'estimate or fixed',
      balanceCents: 'balance', consequence: 'what happens if unpaid',
    };
    const edits = (Object.keys(b) as Array<keyof BillInput>).filter((k) => !same(k)).map((k) => labels[k] ?? k);
    audit(db, p, 'bill_edited', `Edited "${b.name}": ${[...new Set(edits)].join(', ') || 'where savings are held or no change'}`);
  }));
  app.post<{ Params: { id: string }; Body: { endDate: string; moveSavingsTo: string | null; savingsMove?: SavingsMove } }>('/api/bills/:id/retire',
    body({ endDate: { type: 'string' }, moveSavingsTo: orNull(words()), savingsMove }, ['savingsMove']), (req) => change(req, (p) => {
      const bills = readBills(db);
      const funds = readFunds(db);
      const bill = need(bills, req.params.id, 'bill');
      const result = orUserError(() =>
        retireBill({ bills, funds, sessions: [], payments: [] }, bill.id, req.body.endDate, req.body.moveSavingsTo ?? undefined));
      db.prepare('UPDATE bills SET end_date = ? WHERE id = ?').run(req.body.endDate, bill.id);
      if (result.transferNeeded) {
        const accountOf = (id: string) => funds.find((f) => f.id === id)!.accountId;
        moveBetweenAccounts(db, p, funds.find((f) => f.billId === bill.id)!.accountId, accountOf(req.body.moveSavingsTo!), result.movedCents, req.body.savingsMove, `Savings for ${bill.name}, which ended`);
      }
      saveFundBalances(db, funds, result.household.funds, `Retired "${bill.name}"`, p);
      audit(db, p, 'bill_retired', `Retired "${bill.name}"${result.movedCents ? ` and moved ${formatMoney(result.movedCents)} of its savings` : ''}`);
    }));

  type ChoiceInput = { billIds: string[]; cardIds: string[]; choice: Omit<NotPaying, 'decidedBy' | 'decidedOn'> };
  const ids = { type: 'array', items: words(), uniqueItems: true, maxItems: 200 };
  const endChoice = (column: 'bill_id' | 'card_id', id: string, p: Person) =>
    db.prepare(`UPDATE not_paying SET ended_by = ?, ended_on = ? WHERE ${column} = ? AND ended_on IS NULL`).run(p.id, todayFor(db), id);
  app.post<{ Body: ChoiceInput }>('/api/not-paying', body({
    billIds: ids, cardIds: ids,
    choice: exactly({ mode: oneOf('none', 'part', 'paused'), partCents: money, until: { type: 'string' }, reason: words(1000), reviewDate: { type: 'string' } },
      ['partCents', 'until', 'reason', 'reviewDate']),
  }), (req) => change(req, (p) => {
    const { billIds, cardIds, choice } = req.body;
    if (billIds.length + cardIds.length === 0) throw new UserError('Choose at least one bill or card');
    if (choice.reviewDate) orUserError(() => assertDate(choice.reviewDate!));
    const full: NotPaying = { ...choice, decidedBy: p.name, decidedOn: todayFor(db) };
    const items = [
      ...billIds.map((id) => ['bill_id', need(readBills(db), id, 'bill')] as const),
      ...cardIds.map((id) => ['card_id', need(readCards(db), id, 'card')] as const),
    ];
    for (const [column, item] of items) {
      orUserError(() => setNotPaying(item as Parameters<typeof setNotPaying>[0], full));
      endChoice(column, item.id, p);
      db.prepare(`INSERT INTO not_paying (id, ${column}, mode, part_cents, until, reason, review_date, decided_by, decided_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(randomUUID(), item.id, choice.mode, choice.mode === 'part' ? choice.partCents : null, choice.mode === 'paused' ? choice.until : null,
          choice.reason ?? null, choice.reviewDate ?? null, p.id, full.decidedOn);
      audit(db, p, 'not_paying', `Marked "${item.name}" ${choice.mode === 'none' ? 'Not paying' : choice.mode === 'part' ? 'as paying only part' : `as paused until ${choice.until}`}`);
    }
  }));
  app.post<{ Body: { billId: string } | { cardId: string } }>('/api/resume',
    { schema: { body: { anyOf: [exactly({ billId: words() }), exactly({ cardId: words() })] } } }, (req) => change(req, (p) => {
      if ('billId' in req.body) {
        const bill = need(readBills(db), req.body.billId, 'bill');
        const after = resumePaying(bill, todayFor(db));
        db.prepare('UPDATE bills SET next_due = ?, part_paid_cents = ? WHERE id = ?').run(after.nextDue, after.partPaidCents, bill.id);
        endChoice('bill_id', bill.id, p);
        audit(db, p, 'paying_again', `Switched "${bill.name}" back on`);
      } else {
        const card = need(readCards(db), req.body.cardId, 'card');
        endChoice('card_id', card.id, p);
        // Dates that passed meanwhile are not owed, as with bills.
        if (card.nextDue !== null && card.nextDue < todayFor(db)) refreshCardDue(db, card.id);
        audit(db, p, 'paying_again', `Switched "${card.name}" back on`);
      }
    }));

  app.post<{ Params: { id: string }; Body: { upTo: string } }>('/api/bills/:id/already-paid', body({ upTo: { type: 'string' } }), (req) => change(req, (p) => {
    const bill = need(readBills(db), req.params.id, 'bill');
    const after = orUserError(() => markPaidOutside(bill, req.body.upTo));
    db.prepare('UPDATE bills SET next_due = ?, part_paid_cents = ? WHERE id = ?').run(after.nextDue, after.partPaidCents, bill.id);
    audit(db, p, 'paid_outside', `Marked "${bill.name}" as already paid up to ${req.body.upTo}`);
  }));
  app.put<{ Params: { id: string }; Body: { expectedCents: number } }>('/api/bills/:id/expected', body({ expectedCents: money }), (req) => change(req, (p) => {
    const bill = need(readBills(db), req.params.id, 'bill');
    db.prepare('UPDATE bills SET expected_cents = ? WHERE id = ?').run(req.body.expectedCents, bill.id);
    audit(db, p, 'bill_edited', `Edited "${bill.name}": expected amount ${formatMoney(bill.expectedCents)} to ${formatMoney(req.body.expectedCents)}`);
  }));
  app.post<{ Body: { billId: string; title: string; deadline: string; notes: string | null } }>('/api/debt-items',
    body({ billId: words(), title: words(), deadline: { type: 'string' }, notes: orNull(words(5000)) }), (req) => change(req, (p) => {
      const { billId, title, deadline, notes } = req.body;
      const bill = need(readBills(db), billId, 'debt');
      orUserError(() => assertDate(deadline));
      db.prepare('INSERT INTO debt_items (id, bill_id, title, deadline, notes) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), billId, title.trim(), deadline, notes);
      audit(db, p, 'debt_item', `Added "${title.trim()}" to "${bill.name}", due ${deadline}`);
    }));
  app.post<{ Params: { id: string } }>('/api/debt-items/:id/done', (req) => change(req, (p) => {
    const item = db.prepare('SELECT title FROM debt_items WHERE id = ?').get(req.params.id) as { title: string } | undefined;
    if (!item) throw new UserError('That was not found', 404);
    db.prepare('UPDATE debt_items SET done = 1 WHERE id = ?').run(req.params.id);
    audit(db, p, 'debt_item', `Finished "${item.title}"`);
  }));

  // ---- Dated notes on bills and cards
  type NoteInput = { note: string; notedOn: string };
  const noteFields = { note: words(2000), notedOn: { type: 'string' } };
  const checkNote = ({ note, notedOn }: NoteInput) => {
    orUserError(() => assertDate(notedOn));
    if (notedOn > todayFor(db)) throw new UserError('The date of a note cannot be in the future. For something still to come, use Things to look into.');
    return note.trim();
  };
  const findNote = (id: string) => {
    const n = db.prepare('SELECT n.note, n.noted_on AS notedOn, coalesce(b.name, c.name) AS name FROM bill_notes n LEFT JOIN bills b ON b.id = n.bill_id LEFT JOIN cards c ON c.id = n.card_id WHERE n.id = ?')
      .get(id) as (NoteInput & { name: string }) | undefined;
    if (!n) throw new UserError('That note was not found. It may have been removed already.', 404);
    return n;
  };
  app.post<{ Body: NoteInput & { key: string } }>('/api/bill-notes', body({ key: { type: 'string', pattern: '^(bill|card):[\\w-]+$' }, ...noteFields }), (req) => change(req, (p) => {
    const note = checkNote(req.body);
    const [kind, id] = [req.body.key.slice(0, 4), req.body.key.slice(5)];
    const item = kind === 'bill' ? need(readBills(db), id, 'bill') : need(readCards(db), id, 'card');
    db.prepare('INSERT INTO bill_notes (id, bill_id, card_id, note, noted_on, noted_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), kind === 'bill' ? id : null, kind === 'card' ? id : null, note, req.body.notedOn, p.id);
    audit(db, p, 'note', `Added a note to "${item.name}"`);
  }));
  // The old words go to the History, so nothing that was written down is lost.
  app.put<{ Params: { id: string }; Body: NoteInput }>('/api/bill-notes/:id', body(noteFields), (req) => change(req, (p) => {
    const old = findNote(req.params.id);
    const note = checkNote(req.body);
    db.prepare('UPDATE bill_notes SET note = ?, noted_on = ? WHERE id = ?').run(note, req.body.notedOn, req.params.id);
    audit(db, p, 'note', `Corrected a note on "${old.name}". On ${old.notedOn} it said: ${old.note}`);
  }));
  app.post<{ Params: { id: string } }>('/api/bill-notes/:id/remove', (req) => change(req, (p) => {
    const old = findNote(req.params.id);
    db.prepare('DELETE FROM bill_notes WHERE id = ?').run(req.params.id);
    audit(db, p, 'note', `Removed a note on "${old.name}". On ${old.notedOn} it said: ${old.note}`);
  }));

  // ---- The monthly session, one-offs and payments
  const paymentFields = {
    id: { type: 'string', pattern: '^[0-9a-f]{32}$' }, amountCents: money, paidOn: { type: 'string' }, payerId: words(), confirmation: orNull(words()),
  };
  const key = { type: 'string', pattern: '^(bill|card):[\\w-]+$' };
  app.post<{ Body: { month: string; payerId: string } }>('/api/session', body({ month: { type: 'string' }, payerId: words() }), (req) =>
    change(req, (p) => startSession(db, p, req.body.month, req.body.payerId)));
  app.put<{ Body: ProgressInput }>('/api/session/step', body({
    step: words(100), checkingCents: { type: 'integer', minimum: -100_000_000_00, maximum: 100_000_000_00 }, includesEmergency: flag,
    clearedIds: { type: 'array', items: words(), maxItems: 1000 }, card: exactly({ id: words(), balanceCents: money, minimumCents: money, statementCents: orNull(money) }, ['statementCents']),
  }, ['checkingCents', 'includesEmergency', 'clearedIds', 'card']), (req) => change(req, () => saveStep(db, req.body)));
  app.post<{ Body: { cents: number } }>('/api/session/emergency', body({ cents: money }), (req) => change(req, (p) => addFromEmergency(db, p, req.body.cents)));
  app.post<{ Body: AgreeInput }>('/api/session/plan', body({
    planId: words(), overrides: exactly(planFields, Object.keys(planFields)), saveAhead: { type: 'object', additionalProperties: money }, acceptShort: flag,
  }), (req) => change(req, (p) => agreePlan(db, p, req.body)));
  app.post<{ Body: { key: string; reason: string; remindOn?: string } }>('/api/session/skip', body({ key, reason: words(500), remindOn: { type: 'string' } }, ['remindOn']), (req) =>
    change(req, (p) => skip(db, p, req.body.key, req.body.reason.trim(), req.body.remindOn)));
  app.post<{ Body: { key: string } }>('/api/session/undo', body({ key }), (req) => change(req, (p) => undo(db, p, req.body.key)));
  app.post<{ Body: { accountId: string; done: boolean } }>('/api/session/transfer', body({ accountId: words(), done: flag }), (req) =>
    change(req, (p) => transfer(db, p, req.body.accountId, req.body.done)));
  app.post<{ Body: { skipRest: boolean } }>('/api/session/finish', body({ skipRest: flag }), (req) => change(req, (p) => finishSession(db, p, req.body.skipRest)));
  app.post('/api/session/cancel', (req) => change(req, (p) => cancelSession(db, p)));

  app.post<{ Body: PayInput }>('/api/pay', body({ ...paymentFields, key, duesCovered: { type: 'integer', minimum: 1, maximum: 120 }, note: orNull(words(500)), restOwed: flag, paidFrom: words(), due: { type: 'string' } }, ['note', 'restOwed', 'paidFrom', 'due']), (req) =>
    change(req, (p) => pay(db, p, req.body)));
  app.post<{ Body: OneOffInput }>('/api/one-offs', body({ ...paymentFields, label: words(), source: oneOf('unexpected', 'checking', 'living', 'emergency'), paidFrom: words() }, ['paidFrom']), (req) =>
    change(req, (p) => oneOff(db, p, { ...req.body, label: req.body.label.trim() })));
  app.post<{ Body: { ids: string[]; cleared: boolean } }>('/api/payments/cleared', body({ ids: { type: 'array', items: words(), maxItems: 1000 }, cleared: flag }), (req) =>
    change(req, () => setCleared(db, req.body.ids, req.body.cleared)));
  app.put<{ Params: { id: string }; Body: FixInput }>('/api/payments/:id', body({ amountCents: money, paidOn: { type: 'string' }, payerId: words(), confirmation: orNull(words()), paidFrom: words() }, ['paidFrom']), (req) =>
    change(req, (p) => fixPayment(db, p, req.params.id, req.body)));
  app.post<{ Params: { id: string } }>('/api/payments/:id/remove', (req) => change(req, (p) => removePayment(db, p, req.params.id)));
  app.get('/api/payments', () => readPayments(db));

  app.get<{ Params: { month: string } }>('/api/reports/:month', (req) => readReport(db, req.params.month));
  app.get('/api/months', () => readMonths(db));

  // Who has the session open right now. Only a warning, so it is kept in memory.
  const openedAt = new Map<string, { name: string; at: number }>();
  app.post<{ Body: { open: boolean } }>('/api/session/open', body({ open: flag }), (req) => {
    const p = me(req);
    if (req.body.open) openedAt.set(p.id, { name: p.name, at: Date.now() });
    else openedAt.delete(p.id);
    return { others: [...openedAt].filter(([id, o]) => id !== p.id && Date.now() - o.at < STILL_OPEN_MS).map(([, o]) => o.name) };
  });

  // ---- Reminders and jobs
  const leadList = { type: 'array', maxItems: 10, uniqueItems: true, items: { type: 'integer', minimum: 0, maximum: 365 } };
  app.put<{ Body: { monthly: number[]; other: number[] } }>('/api/settings/reminders', body({ monthly: leadList, other: leadList }), (req) => change(req, (p) => {
    setSetting(db, 'leadDays', JSON.stringify(req.body));
    audit(db, p, 'settings', 'Changed the usual reminder days for new bills');
  }));
  app.post<{ Body: { kind: string; refId: string; date: string; until: string } }>('/api/snooze',
    body({ kind: words(20), refId: words(), date: { type: 'string' }, until: { type: 'string' } }), (req) => change(req, () => {
      const { kind, refId, date, until } = req.body;
      orUserError(() => { assertDate(date); assertDate(until); });
      snooze(db, kind, refId, date, until);
    }));
  app.post<{ Body: { note: string } }>('/api/follow-ups', body({ note: words(500) }), (req) => change(req, (p) => {
    const note = req.body.note.trim();
    db.prepare('INSERT INTO follow_ups (id, note, added_on, added_by) VALUES (?, ?, ?, ?)').run(randomUUID(), note, todayFor(db), p.id);
    audit(db, p, 'follow_up', `To look into: ${note}`);
  }));
  app.post<{ Params: { id: string } }>('/api/follow-ups/:id/done', (req) => change(req, (p) => {
    const item = db.prepare('SELECT note FROM follow_ups WHERE id = ? AND done_on IS NULL').get(req.params.id) as { note: string } | undefined;
    if (!item) throw new UserError('That was not found. It may be done already.', 404);
    db.prepare('UPDATE follow_ups SET done_on = ? WHERE id = ?').run(todayFor(db), req.params.id);
    audit(db, p, 'follow_up', `Looked into: ${item.note}`);
  }));
  app.post<{ Params: { id: string } }>('/api/bills/:id/price-seen', (req) => change(req, (p) => {
    const bill = need(readBills(db), req.params.id, 'bill');
    const rise = readPrices(db, [bill], todayFor(db))[0]?.rise;
    // Pressed twice, or on two phones.
    if (!rise) return;
    db.prepare('UPDATE bills SET price_seen_cents = ? WHERE id = ?').run(rise.toCents, bill.id);
    audit(db, p, 'bill', `Saw that ${bill.name} went from ${formatMoney(rise.fromCents)} to ${formatMoney(rise.toCents)}`);
  }));
  app.put<{ Body: { billIds: string[] } }>('/api/subscriptions', body({ billIds: { type: 'array', maxItems: 1000, items: words() } }), (req) => change(req, (p) => {
    const bills = readBills(db);
    const chosen = new Set(req.body.billIds.map((id) => need(bills, id, 'bill').id));
    const changed = bills.filter((b) => b.endDate === null && isRepeating(b) && b.subscription !== chosen.has(b.id));
    for (const b of changed) db.prepare('UPDATE bills SET is_subscription = ? WHERE id = ?').run(Number(chosen.has(b.id)), b.id);
    if (changed.length) audit(db, p, 'bill_edited', `Changed what counts as a subscription: ${changed.map((b) => `${b.name} ${chosen.has(b.id) ? 'yes' : 'no'}`).join(', ')}`);
  }));
  app.put<{ Body: { note: string | null } }>('/api/handover-note', body({ note: orNull(words(5000)) }), (req) => change(req, (p) => {
    if (req.body.note) setSetting(db, 'handoverNote', req.body.note.trim());
    else db.prepare("DELETE FROM settings WHERE key = 'handoverNote'").run();
    audit(db, p, 'settings', 'Changed the note for whoever takes over the bills');
  }));

  // ---- Calendar. Calendar apps cannot sign in, so the long secret in the address is what lets them read it.
  const calendarFile = (person: Person, reply: FastifyReply) => reply.headers({ 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, no-store' })
    // Invented bills stay out of real calendars.
    .send(toIcs(getSetting(db, 'sampleData') === undefined ? calendarEvents(changed(person)) : []));
  app.get('/api/calendar.ics', (req, reply) => calendarFile(me(req), reply.header('content-disposition', 'attachment; filename="duewright-due-dates.ics"')));
  app.get<{ Params: { key: string } }>('/calendar/:key.ics', (req, reply) => {
    const person = db.prepare('SELECT id, name FROM people ORDER BY rowid').get() as Person | undefined;
    if (!person || !isCalendarKey(db, req.params.key)) throw new UserError('Not found', 404);
    return calendarFile(person, reply);
  });
  app.post<{ Body: { on: boolean } }>('/api/calendar', body({ on: flag }), (req) => {
    let key: string | null = null;
    const state = change(req, (p) => {
      if (req.body.on) key = newCalendarKey(db);
      else stopCalendar(db);
      audit(db, p, 'settings', req.body.on ? 'Made a new calendar address' : 'Turned off the calendar address');
    });
    return { key, state };
  });

  type TaskInput = { name: string; notes: string | null; nextDue: string; dueDay: number; everyMonths: number | null; leadDays: number };
  const taskBody = body({
    name: words(), notes: orNull(words(5000)), nextDue: { type: 'string' }, dueDay, everyMonths: orNull({ type: 'integer', minimum: 1, maximum: 120 }),
    leadDays: { type: 'integer', minimum: 0, maximum: 365 },
  });
  const saveTask = (id: string, t: TaskInput, p: Person) => {
    orUserError(() => assertDate(t.nextDue));
    if (dateInMonth(monthOf(t.nextDue), t.dueDay) !== t.nextDue) throw new UserError('The date and the usual day do not match');
    db.prepare(`INSERT INTO tasks (id, name, notes, next_due, due_day, every_months, lead_days) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, notes = excluded.notes, next_due = excluded.next_due, due_day = excluded.due_day,
      every_months = excluded.every_months, lead_days = excluded.lead_days`).run(id, t.name.trim(), t.notes, t.nextDue, t.dueDay, t.everyMonths, t.leadDays);
    audit(db, p, 'task', `Saved the job "${t.name.trim()}"`);
  };
  app.post<{ Body: TaskInput }>('/api/tasks', taskBody, (req) => change(req, (p) => saveTask(randomUUID(), req.body, p)));
  app.put<{ Params: { id: string }; Body: TaskInput }>('/api/tasks/:id', taskBody, (req) =>
    change(req, (p) => saveTask(need(readTasks(db), req.params.id, 'job').id, req.body, p)));
  app.post<{ Params: { id: string } }>('/api/tasks/:id/done', (req) => change(req, (p) => {
    const task = need(readTasks(db), req.params.id, 'job');
    db.prepare('UPDATE tasks SET next_due = ? WHERE id = ?').run(taskDone(task, todayFor(db)), task.id);
    audit(db, p, 'task', `Finished "${task.name}"`);
  }));
  app.post<{ Params: { id: string } }>('/api/tasks/:id/retire', (req) => change(req, (p) => {
    const task = need(readTasks(db), req.params.id, 'job');
    db.prepare('UPDATE tasks SET end_date = ? WHERE id = ?').run(todayFor(db), task.id);
    audit(db, p, 'task', `Stopped reminding about "${task.name}"`);
  }));
  app.post<{ Params: { id: string }; Body: { kind: 'checkup' | 'exchange' } }>('/api/accounts/:id/events', body({ kind: oneOf('checkup', 'exchange') }), (req) =>
    change(req, (p) => {
      const account = need(readAccounts(db), req.params.id, 'account');
      if (!account.ableFeatures) throw new UserError('The checkup is switched off for this account');
      db.prepare('INSERT INTO account_events (id, account_id, kind, done_on, done_by) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), account.id, req.body.kind, todayFor(db), p.id);
      audit(db, p, 'account_event', req.body.kind === 'checkup' ? `Did the checkup of "${account.name}"` : `Recorded an investment change in "${account.name}"`);
    }));

  // ---- First-run setup and sample data
  app.post('/api/setup-done', (req) => change(req, () => setSetting(db, 'setupDone', todayFor(db))));
  app.post('/api/sample', (req) => change(req, (p) => {
    addSampleData(db, p);
    audit(db, p, 'sample', 'Added sample data');
  }));
  app.post('/api/sample/remove', (req) => {
    if (getSetting(db, 'sampleData')) createBackup(db, options.backupFolder, `before-sample-removal-${stamp()}`);
    return change(req, (p) => {
      removeSampleData(db);
      audit(db, p, 'sample', 'Removed the sample data');
    });
  });

  // ---- Plans
  const savePlan = (id: string, name: string, input: PlanSettings, isNew: boolean) => {
    const s = orUserError(() => effectivePlan(input));
    const taken = db.prepare('SELECT 1 FROM plans WHERE lower(name) = lower(?) AND id <> ?').get(name, id);
    if (taken) throw new UserError('Another plan already has that name');
    db.prepare(isNew
      ? `INSERT INTO plans (name, living_cents, holiday_cents, unexpected_cents, emergency_cents, extra_card_mode, extra_card_cents, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      : `UPDATE plans SET name = ?, living_cents = ?, holiday_cents = ?, unexpected_cents = ?, emergency_cents = ?, extra_card_mode = ?, extra_card_cents = ? WHERE id = ?`)
      .run(name, s.livingCents, s.holidayCents, s.unexpectedCents, s.emergencyCents, s.extraCard.mode, s.extraCard.mode === 'fixed' ? s.extraCard.cents : 0, id);
  };
  const planBody = body({ name: words(60), settings: exactly(planFields) });
  type PlanBody = { name: string; settings: PlanSettings };
  app.post<{ Body: PlanBody }>('/api/plans', planBody, (req) => change(req, (p) => {
    savePlan(randomUUID(), req.body.name.trim(), req.body.settings, true);
    audit(db, p, 'plan_added', `Added the plan "${req.body.name.trim()}"`);
  }));
  app.put<{ Params: { id: string }; Body: PlanBody }>('/api/plans/:id', planBody, (req) => change(req, (p) => {
    if (!db.prepare('SELECT 1 FROM plans WHERE id = ?').get(req.params.id)) throw new UserError('That plan was not found', 404);
    savePlan(req.params.id, req.body.name.trim(), req.body.settings, false);
    audit(db, p, 'plan_edited', `Edited the plan "${req.body.name.trim()}"`);
  }));
  app.put<{ Params: { month: string }; Body: { planId: string; overrides: Partial<PlanSettings> } }>('/api/months/:month',
    body({ planId: words(), overrides: exactly(planFields, Object.keys(planFields)) }), (req) => change(req, (p) => {
      orUserError(() => assertSession(req.params.month, scheduleOf(db)));
      const plan = db.prepare('SELECT name FROM plans WHERE id = ?').get(req.body.planId) as { name: string } | undefined;
      if (!plan) throw new UserError('That plan was not found', 404);
      db.prepare(`INSERT INTO month_plans (month, plan_id, overrides) VALUES (?, ?, ?)
        ON CONFLICT (month) DO UPDATE SET plan_id = excluded.plan_id, overrides = excluded.overrides`)
        .run(req.params.month, req.body.planId, JSON.stringify(req.body.overrides));
      const count = Object.keys(req.body.overrides).length;
      audit(db, p, 'month_plan', `Set ${req.params.month} to the plan "${plan.name}"${count ? `, with ${count} change${count > 1 ? 's' : ''} for that month` : ''}`);
    }));

  // ---- Savings
  type FundInput = { label: string; accountId: string; targetCents: number | null };
  const fundFields = { label: words(100), accountId: words(), targetCents: orNull(money) };
  const checkFund = (kind: string, accountId: string) => {
    const account = need(readAccounts(db), accountId, 'account');
    if (kind === 'holiday' && account.type === 'savings') throw new UserError('Holiday and gift money cannot be held in the big-bill savings account. Choose a vault.');
  };
  app.post<{ Body: FundInput & { kind: 'emergency' | 'unexpected' | 'holiday' } }>('/api/funds',
    body({ kind: oneOf('emergency', 'unexpected', 'holiday'), ...fundFields }), (req) => change(req, (p) => {
      const f = req.body;
      checkFund(f.kind, f.accountId);
      if (readFunds(db).some((x) => x.kind === f.kind)) throw new UserError('You already have one of these');
      db.prepare('INSERT INTO funds (id, label, kind, account_id, target_cents) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), f.label.trim(), f.kind, f.accountId, f.targetCents);
      audit(db, p, 'savings_added', `Added the savings item "${f.label.trim()}"`);
    }));
  app.put<{ Params: { id: string }; Body: FundInput & { savingsMove?: SavingsMove } }>('/api/funds/:id', body({ ...fundFields, savingsMove }, ['savingsMove']), (req) => change(req, (p) => {
    const f = req.body;
    const old = need(readFunds(db), req.params.id, 'savings item');
    checkFund(old.kind, f.accountId);
    holdFundIn(db, p, old, f.accountId, f.savingsMove);
    db.prepare('UPDATE funds SET label = ?, target_cents = ? WHERE id = ?').run(f.label.trim(), f.targetCents, old.id);
    audit(db, p, 'savings_edited', `Edited the savings item "${f.label.trim()}"`);
  }));
  /** Only for one that was never used. Its history could not be explained without it. */
  app.post<{ Params: { id: string } }>('/api/funds/:id/remove', (req) => change(req, (p) => {
    const f = need(readFunds(db), req.params.id, 'savings item');
    if (f.kind === 'bill') throw new UserError('This is money saved for a bill. Change the bill instead.');
    if (f.balanceCents !== 0) throw new UserError(`"${f.label}" still holds ${formatMoney(f.balanceCents)}. Move that somewhere else first.`);
    const open = db.prepare("SELECT progress FROM sessions WHERE status = 'active'").get() as { progress: string } | undefined;
    if (open && JSON.parse(open.progress).plan) throw new UserError('Finish the open bill session first. It has already worked out what goes to each account.', 409);
    if (db.prepare('SELECT 1 FROM payments WHERE fund_id = ? UNION ALL SELECT 1 FROM fund_movements WHERE fund_id = ?').get(f.id, f.id)) {
      throw new UserError(`"${f.label}" has been used, so it stays for your records. Set its amount to $0.00 in your monthly plans, and nothing more goes into it.`);
    }
    // With no savings item to go to, the plans' amount would be kept back in checking every month.
    const [column, setting] = ({ emergency: ['emergency_cents', 'emergencyCents'], unexpected: ['unexpected_cents', 'unexpectedCents'], holiday: ['holiday_cents', 'holidayCents'] } as const)[f.kind];
    const stopped = (db.prepare(`SELECT name FROM plans WHERE ${column} > 0 ORDER BY rowid`).all() as Array<{ name: string }>).map((x) => x.name);
    db.prepare(`UPDATE plans SET ${column} = 0`).run();
    db.prepare("UPDATE month_plans SET overrides = json_remove(overrides, ?) WHERE month NOT IN (SELECT month FROM sessions WHERE status = 'completed')").run(`$.${setting}`);
    db.prepare('DELETE FROM funds WHERE id = ?').run(f.id);
    audit(db, p, 'savings_removed', `Removed the savings item "${f.label}", which was never used${stopped.length ? `. Nothing goes into it any more in the plan ${stopped.map((n) => `"${n}"`).join(', ')}` : ''}`);
  }));
  app.post<{ Body: { from: string; to: string; cents: number } }>('/api/funds/move', body({ from: words(), to: words(), cents: money }), (req) => change(req, (p) => {
    const { from, to, cents } = req.body;
    const funds = readFunds(db);
    const [a, b] = [need(funds, from, 'savings item'), need(funds, to, 'savings item')];
    if (a.id === b.id || cents === 0) throw new UserError('Choose two different savings items and an amount');
    if (a.balanceCents < cents) throw new UserError(`"${a.label}" only has ${formatMoney(a.balanceCents)}`);
    const after = funds.map((f) => ({ ...f, balanceCents: f.balanceCents + (f.id === b.id ? cents : f.id === a.id ? -cents : 0) }));
    moveFundMoney(db, funds, after, `Moved from "${a.label}" to "${b.label}"`, p);
    if (a.accountId !== b.accountId) recordTransfer(db, p, { from: a.accountId, to: b.accountId, cents, reason: `${a.label} to ${b.label}` });
    audit(db, p, 'savings_moved', `Moved ${formatMoney(cents)} from "${a.label}" to "${b.label}"`);
  }));
  // Such as putting savings on a prepaid card. The bill is recorded when the card pays it.
  app.post<{ Params: { id: string }; Body: { fundId: string; cents: number } }>('/api/accounts/:id/load', body({ fundId: words(), cents: money }), (req) => change(req, (p) => {
    const account = need(readAccounts(db), req.params.id, 'account');
    if (account.type !== 'checking') throw new UserError('Choose a checking account');
    const { fundId, cents } = req.body;
    const funds = readFunds(db);
    const fund = need(funds, fundId, 'savings item');
    if (cents === 0) throw new UserError('Enter how much was moved');
    moveFundMoney(db, funds, takeFromFund(funds, fund, cents), `Moved to "${account.name}"`, p);
    if (account.balanceOn === null) db.prepare('UPDATE accounts SET balance_on = ? WHERE id = ?').run(todayFor(db), account.id);
    recordTransfer(db, p, { from: fund.accountId, to: account.id, cents, reason: `From ${fund.label}`, loads: true });
    audit(db, p, 'savings_moved', `Moved ${formatMoney(cents)} from "${fund.label}" to "${account.name}"`);
  }));
  app.get('/api/transfers', () => readTransfers(db));
  app.put<{ Body: { monthlyCents: number } }>('/api/emergency-refill', body({ monthlyCents: money }), (req) => change(req, (p) => chooseRefill(db, p, req.body.monthlyCents)));
  app.put<{ Params: { id: string }; Body: { realCents: number; changes: Record<string, number>; clearedIds?: string[] } }>('/api/accounts/:id/balance',
    body({ realCents: { type: 'integer' }, changes: { type: 'object', additionalProperties: { type: 'integer' } }, clearedIds: { type: 'array', items: words(), maxItems: 1000 } }, ['clearedIds']), (req) => change(req, (p) => {
      const account = need(readAccounts(db), req.params.id, 'account');
      const { realCents, changes, clearedIds = [] } = req.body;
      const funds = readFunds(db);
      if (funds.some((f) => f.accountId === account.id)) {
        const after = orUserError(() => assignDifference(funds, account.id, realCents, changes));
        saveFundBalances(db, funds, after, 'Matched to the real balance', p);
        if (!reconcile(after, account.id, realCents).matches) throw new Error('Portions do not add up');
      }
      if (account.type === 'checking') {
        checkingEntered(db, account.id);
        setCleared(db, clearedIds, true, true);
      }
      db.prepare('UPDATE accounts SET balance_cents = ?, balance_on = ? WHERE id = ?').run(realCents, todayFor(db), account.id);
      audit(db, p, 'balance', `Entered ${formatMoney(realCents)} as the balance of "${account.name}"`);
    }));

  // ---- Updating. Only to the newer release the app found by itself, so nobody can use this to install anything else.
  app.post<{ Body: { version: string } }>('/api/update', body({ version: words(20) }), (req) => {
    const { selfUpdate } = options;
    if (!selfUpdate?.status()) throw new UserError('The Update button is not set up on this server');
    if (selfUpdate.isBusy()) throw new UserError('An update is already running');
    const { version } = req.body;
    if (version !== options.update?.().newer) throw new UserError('That version is not available. Reload the page and look again.');
    createBackup(db, options.backupFolder, `before-update-${stamp()}`);
    const state = change(req, (p) => audit(db, p, 'update', `Asked for the update from ${options.version} to ${version}`));
    selfUpdate.ask(version);
    return { ...state, selfUpdate: selfUpdate.status() };
  });

  // ---- Reminders by email. Everyone here has equal rights, so anyone may change them, but only with their own password:
  // a phone left open is not enough to point the server at another mail server or send the reminders to someone else.
  const email = () => {
    if (!options.email) throw new UserError('Email reminders are not available here');
    return options.email;
  };
  const emailAddress = { type: 'string', maxLength: 254, pattern: '^[^\\s@,;<>"()\\\\]+@[^\\s@,;<>"()\\\\]+\\.[^\\s@,;<>"()\\\\]+$' };
  app.get('/api/email', () => email().view());
  app.post<{ Body: EmailInput & { password: string } }>('/api/email', body({
    password: { type: 'string', maxLength: 200 },
    // A name, never a bare address or this machine itself.
    host: { type: 'string', maxLength: 253, pattern: '^([a-z0-9-]+\\.)+[a-z]{2,63}$' },
    port: { type: 'integer', enum: MAIL_PORTS }, user: words(254), from: emailAddress,
    to: { type: 'array', minItems: 1, maxItems: 5, uniqueItems: true, items: emailAddress }, mailPassword: orNull(words(500)),
  }), async (req) => {
    const { password, ...input } = req.body;
    await confirmPassword(db, me(req), password);
    await email().save(input);
    return { state: change(req, (p) => audit(db, p, 'settings', `Set up reminders by email through ${input.host}, to ${input.to.join(' and ')}`)), email: email().view() };
  });
  // No password: it only goes to the addresses that are already set, and only so many times.
  app.post('/api/email/test', async () => {
    await email().test();
    return { ok: true };
  });
  app.post<{ Body: { password: string; to: 'off' | 'server' } }>('/api/email/switch', body({ password: ownPassword, to: oneOf('off', 'server') }), async (req) => {
    await confirmPassword(db, me(req), req.body.password);
    const off = req.body.to === 'off';
    if (off) email().turnOff();
    else email().useServerSettings();
    return { state: change(req, (p) => audit(db, p, 'settings', off ? 'Turned off reminders by email' : "Reminders by email now use the server's own settings")), email: email().view() };
  });

  // ---- Backup, restore and import
  app.post('/api/backup', (req) => {
    createBackup(db, options.backupFolder, `manual-${stamp()}`);
    return changed(me(req));
  });
  // The file also holds what signs people in, and restoring replaces it. So both ask for the password.
  app.post<{ Body: { password: string } }>('/api/export', body({ password: ownPassword }), async (req) => {
    await confirmPassword(db, me(req), req.body.password);
    audit(db, me(req), 'backup', 'Downloaded everything as a file');
    return exportData(db);
  });
  app.post<{ Body: { password: string; file: Export } }>('/api/restore', { bodyLimit: BIG_FILE, ...body({ password: ownPassword, file: {} }) }, async (req, reply) => {
    const { password, file } = req.body;
    const by = me(req).name;
    await confirmPassword(db, me(req), password);
    restoreData(db, file, options.backupFolder);
    audit(db, null, 'restored', `${by} restored a backup made ${String(file.exportedAt).slice(0, 10)}`);
    setCookie(req, reply, '', 0);
    return { ok: true };
  });

  // Bills from a spreadsheet, already checked on screen. All of them are added, or none.
  app.post<{ Body: { bills: BillInput[] } }>('/api/import/bills', {
    bodyLimit: BIG_FILE, ...body({ bills: { type: 'array', minItems: 1, maxItems: 500, items: billBody.schema.body } }),
  }, (req) => {
    if (getSetting(db, 'sampleData')) throw new UserError('Remove the sample data first, so it does not mix with your records');
    const names = new Set(readBills(db).filter((b) => b.endDate === null).map((b) => b.name.toLowerCase()));
    const bills = req.body.bills.map(checkBill);
    for (const { name } of bills) {
      if (names.has(name.toLowerCase())) throw new UserError(`"${name}" is already here. Nothing was added.`, 409);
      names.add(name.toLowerCase());
    }
    createBackup(db, options.backupFolder, `before-import-${stamp()}`);
    return change(req, (p) => {
      for (const b of bills) writeBill(db, p, null, b);
      audit(db, p, 'imported', `Added ${bills.length} bill${bills.length > 1 ? 's' : ''} from a spreadsheet: ${bills.map((b) => b.name).join(', ')}`);
    });
  });

  type ImportBody = { legacy: unknown; billList: unknown };
  const propose = ({ legacy, billList }: ImportBody) => {
    if (billList !== null && !isBillList(billList)) throw new UserError('That bill list file could not be read');
    return orUserError(() => readLegacy(legacy, billList as never, todayFor(db)));
  };
  app.post<{ Body: ImportBody }>('/api/import/preview', { bodyLimit: BIG_FILE, ...body({ legacy: {}, billList: {} }) }, (req) => propose(req.body));
  app.post<{ Body: ImportBody & { choices: Record<string, ImportChoice> } }>('/api/import/commit', {
    bodyLimit: BIG_FILE,
    ...body({
      legacy: {}, billList: {},
      choices: { type: 'object', additionalProperties: exactly({ include: flag, nextDue: { type: 'string' }, dueDay, expectedCents: money, priority: oneOf('survival', 'required', 'flexible') }) },
    }),
  }, (req) => {
    if (getSetting(db, 'sampleData')) throw new UserError('Remove the sample data first, so it does not mix with your records');
    const proposal = propose(req.body);
    createBackup(db, options.backupFolder, `before-import-${stamp()}`);
    commitImport(db, proposal, req.body.choices, me(req));
    return changed(me(req));
  });

  if (options.webFolder) {
    app.register(fastifyStatic, {
      root: options.webFolder,
      setHeaders: (reply, path) => {
        // Files in assets/ have a new name whenever they change. Everything else is checked every time.
        reply.header('cache-control', path.startsWith(join(options.webFolder!, 'assets')) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  return app;
}
