import type { Cents, ISODate, Month, SessionTransfer } from '../money/index.ts';
import { sum } from '../money/index.ts';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';

type ReportItem = {
  key: string; label: string; kind: 'bill' | 'card'; status: 'paid' | 'part' | 'skipped' | 'notPaying';
  /** The whole amount expected. For a card, its minimum. */
  plannedCents: Cents;
  reason: string | null;
};
/** Written once, when a session is finished, so balances and names that change later do not change the report. */
export type FinishedMonth = {
  finishedOn: ISODate; payer: string; planName: string;
  moneyInCents: Cents; livingCents: Cents; leftCents: Cents;
  items: ReportItem[];
  transfers: Array<SessionTransfer & { accountName: string; done: boolean }>;
  goals: Array<{ label: string; balanceCents: Cents; goalCents: Cents | null }>;
  cards: Array<{ name: string; balanceCents: Cents }>;
};
type Paid = { key: string | null; label: string; amountCents: Cents; fromFundCents: Cents; source: string; paidOn: ISODate; paidBy: string; confirmation: string | null; note: string | null };
/** `summary` is null for a session finished before reports existed. Its payments are still listed. */
export type Report = { month: Month; summary: FinishedMonth | null; payments: Paid[]; otherPayments: Paid[] };

/** One finished month as totals, for comparing. The last two are null for a month finished before reports existed. */
export type MonthTotals = { month: Month; paidCents: Cents; savedCents: Cents | null; owedCents: Cents | null };
/** Oldest first. A month's payments are the same ones its report lists. */
export function readMonths(db: Db): MonthTotals[] {
  const rows = db.prepare(`SELECT month, progress,
    (SELECT coalesce(sum(p.amount_cents), 0) FROM payments p WHERE p.session_id = s.id OR (p.session_id IS NULL AND substr(p.paid_on, 1, 7) = s.month)) AS paidCents
    FROM sessions s WHERE status = 'completed' ORDER BY month`).all() as Array<{ month: Month; progress: string; paidCents: Cents }>;
  return rows.map(({ month, progress, paidCents }) => {
    const { finished } = JSON.parse(progress) as { finished?: FinishedMonth };
    return {
      month, paidCents, savedCents: finished ? sum(finished.goals.map((g) => g.balanceCents)) : null,
      owedCents: finished ? sum(finished.cards.map((c) => c.balanceCents)) : null,
    };
  });
}

export function readReport(db: Db, month: Month): Report {
  const row = db.prepare("SELECT id, progress FROM sessions WHERE month = ? AND status = 'completed'").get(month) as { id: string; progress: string } | undefined;
  if (!row) throw new UserError('There is no finished session for that month', 404);
  const { finished } = JSON.parse(row.progress) as { finished?: FinishedMonth };
  const paid = (where: string, value: string) => db.prepare(`SELECT CASE WHEN p.bill_id IS NOT NULL THEN 'bill:' || p.bill_id WHEN p.card_id IS NOT NULL THEN 'card:' || p.card_id END AS key,
    p.label, p.amount_cents AS amountCents, p.from_fund_cents AS fromFundCents, p.source, p.paid_on AS paidOn, who.name AS paidBy, p.confirmation, p.note
    FROM payments p JOIN people who ON who.id = p.paid_by WHERE ${where} ORDER BY p.paid_on, p.rowid`).all(value) as Paid[];
  return {
    month, summary: finished ?? null, payments: paid('p.session_id = ?', row.id),
    otherPayments: paid('p.session_id IS NULL AND substr(p.paid_on, 1, 7) = ?', month),
  };
}
