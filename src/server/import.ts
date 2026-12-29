import { randomUUID } from 'node:crypto';
import type { ImportProposal } from '../import/legacy.ts';
import { assertDate, dateInMonth, dayOf, monthOf } from '../money/index.ts';
import type { Priority } from '../money/index.ts';
import type { Person } from './auth.ts';
import type { Db } from './db.ts';
import { orUserError, UserError } from './errors.ts';
import { audit, getSetting, readFunds, refreshCardDue, saveFundBalances, setSetting, todayFor, writeBill } from './store.ts';

export type ImportChoice = { include: boolean; nextDue: string; dueDay: number; expectedCents: number; priority: Priority };

/** Saves an import after a person has checked it. Everything is saved, or nothing is. */
export function commitImport(db: Db, proposal: ImportProposal, choices: Record<string, ImportChoice>, me: Person): void {
  if (getSetting(db, 'legacyImportedOn') !== undefined) {
    throw new UserError('The old app was already imported. To do it again, restore the backup made before that import.');
  }
  db.transaction(() => {
    const today = todayFor(db);
    const people = new Map<string, string>();
    for (const name of proposal.people) {
      const found = db.prepare('SELECT id FROM people WHERE lower(name) = lower(?)').get(name) as { id: string } | undefined;
      const id = found?.id ?? randomUUID();
      // Someone known only from old records gets a name but cannot sign in.
      if (!found) db.prepare('INSERT INTO people (id, name, created_at) VALUES (?, ?, ?)').run(id, name, new Date().toISOString());
      people.set(name, id);
    }

    const included = proposal.bills.filter((b) => choices[b.key]?.include);
    let emergencyCents = proposal.emergencyCents;
    const needsSavings = emergencyCents > 0 || proposal.bills.some((b) => b.savedCents > 0 || b.saveAhead);
    let savingsId = (db.prepare("SELECT id FROM accounts WHERE type = 'savings' AND closed_on IS NULL ORDER BY rowid").get() as { id: string } | undefined)?.id ?? null;
    if (needsSavings && savingsId === null) {
      savingsId = randomUUID();
      db.prepare("INSERT INTO accounts (id, name, type) VALUES (?, 'Big-bill savings', 'savings')").run(savingsId);
    }

    const billIds = new Map<string, string>();
    const before = () => readFunds(db);
    for (const b of proposal.bills) {
      const choice = choices[b.key];
      if (!choice?.include) {
        emergencyCents += b.savedCents;
        continue;
      }
      orUserError(() => assertDate(choice.nextDue));
      if (dateInMonth(monthOf(choice.nextDue), choice.dueDay) !== choice.nextDue) choice.dueDay = dayOf(choice.nextDue);
      const id = writeBill(db, me, null, {
        ...b, priority: choice.priority, nextDue: choice.nextDue, dueDay: choice.dueDay, expectedCents: choice.expectedCents,
        amountIsEstimate: true, balanceCents: null, paidFrom: 'checking', heldIn: b.saveAhead ? savingsId : null,
        leadDays: b.everyMonths === 1 ? [7] : [60, 30, 7], consequence: null,
      });
      billIds.set(b.key, id);
      if (b.saveAhead && b.savedCents > 0) {
        const funds = before();
        saveFundBalances(db, funds, funds.map((f) => (f.billId === id ? { ...f, balanceCents: b.savedCents } : f)), 'Imported from the old app', me);
      } else emergencyCents += b.savedCents;
    }
    if (emergencyCents > 0) {
      let fund = before().find((f) => f.kind === 'emergency');
      if (!fund) {
        db.prepare("INSERT INTO funds (id, label, kind, account_id) VALUES (?, 'Emergency fund', 'emergency', ?)").run(randomUUID(), savingsId);
        fund = before().find((f) => f.kind === 'emergency')!;
      }
      const funds = before();
      saveFundBalances(db, funds, funds.map((f) => (f.id === fund.id ? { ...f, balanceCents: f.balanceCents + emergencyCents } : f)), 'Imported from the old app', me);
    }
    if (savingsId) {
      db.prepare(`UPDATE accounts SET balance_on = ?, balance_cents =
        (SELECT coalesce(sum(balance_cents), 0) FROM funds WHERE account_id = accounts.id) WHERE id = ?`).run(today, savingsId);
    }

    const cardIds = new Map<string, string>();
    for (const c of proposal.cards) {
      const id = randomUUID();
      db.prepare('INSERT INTO cards (id, name, website, phone, due_day) VALUES (?, ?, ?, ?, ?)').run(id, c.name, c.website, c.phone, c.dueDay);
      refreshCardDue(db, id);
      cardIds.set(c.key, id);
    }

    for (const s of proposal.sessions) {
      const payer = people.get(s.payer)!;
      let sessionId: string | null = null;
      if (!s.offCycle) {
        sessionId = (db.prepare('SELECT id FROM sessions WHERE month = ?').get(s.month) as { id: string } | undefined)?.id ?? null;
        if (sessionId === null) {
          sessionId = randomUUID();
          db.prepare("INSERT INTO sessions (id, month, status, started_by, started_at, completed_at) VALUES (?, ?, 'completed', ?, ?, ?)")
            .run(sessionId, s.month, payer, s.date, s.date);
        }
      }
      for (const p of s.payments) {
        db.prepare(`INSERT INTO payments (id, bill_id, card_id, session_id, label, amount_cents, source, paid_on, paid_by, cleared, in_balance, note)
          VALUES (?, ?, ?, ?, ?, ?, 'checking', ?, ?, 1, 1, ?)`)
          .run(randomUUID(), (p.billKey && billIds.get(p.billKey)) ?? null, (p.cardKey && cardIds.get(p.cardKey)) ?? null, sessionId,
            p.label, p.amountCents, s.date, payer, p.note);
      }
      if (sessionId) {
        for (const k of s.skips) {
          db.prepare('INSERT INTO skips (id, session_id, reason, skipped_by) VALUES (?, ?, ?, ?)')
            .run(randomUUID(), sessionId, `${k.label}: ${k.reason}`, payer);
        }
      }
    }
    for (const a of proposal.audit) {
      db.prepare('INSERT INTO audit_log (at, person_id, action, detail) VALUES (?, ?, ?, ?)').run(a.at, people.get(a.who)!, a.action, a.detail);
    }
    setSetting(db, 'legacyImportedOn', today);
    audit(db, me, 'imported', `Imported the old app. Bills: ${included.length}, cards: ${proposal.cards.length}, sessions: ${proposal.sessions.length}`);
  })();
}
