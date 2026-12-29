import type { Cents, ISODate, Month, SessionKey, SessionTransfer } from '../money/index.ts';
import { addMonths, isMonthKey, monthOf, sum } from '../money/index.ts';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';
import { billAccount } from './store.ts';

type ReportItem = {
  key: string; label: string; kind: 'bill' | 'card'; status: 'paid' | 'part' | 'skipped' | 'notPaying';
  /** The whole amount expected. For a card, its minimum. */
  plannedCents: Cents;
  reason: string | null;
  /** A bill that comes every week or two, so what is not paid yet is mostly for later dates. */
  weekly?: boolean;
};
/** Written once, when a session is finished, so balances and names that change later do not change the report. */
export type FinishedMonth = {
  finishedOn: ISODate; payer: string; planName: string;
  moneyInCents: Cents; livingCents: Cents; heldCents?: Cents; noPlaceCents?: Cents; leftCents: Cents;
  items: ReportItem[];
  transfers: Array<SessionTransfer & { accountName: string; done: boolean }>;
  goals: Array<{ label: string; balanceCents: Cents; goalCents: Cents | null }>;
  cards: Array<{ name: string; balanceCents: Cents }>;
};
type Paid = { key: string | null; label: string; amountCents: Cents; fromFundCents: Cents; source: string; /** Only when it was not the usual account. */ account: string | null; paidOn: ISODate; paidBy: string; confirmation: string | null; note: string | null };
/** `summary` is null for a session finished before reports existed. Its payments are still listed. */
export type Report = { month: SessionKey; summary: FinishedMonth | null; payments: Paid[]; otherPayments: Paid[] };

/** One month's finished sessions as totals, for comparing. The last two are null for a month finished before reports existed. */
export type MonthTotals = { month: Month; paidCents: Cents; savedCents: Cents | null; owedCents: Cents | null };

/** Payments outside a session count toward its month. With several paydays, they count toward the latest one. */
function outsideDates(db: Db, key: SessionKey): { from: string; before: string } {
  const { next } = db.prepare('SELECT min(month) AS next FROM sessions WHERE month > ?').get(key) as { next: SessionKey | null };
  const end = isMonthKey(key) ? addMonths(key, 1) : '9999';
  return { from: key, before: next !== null && next < end ? next : end };
}

/** Oldest first. A month's payments are the same ones its reports list. */
export function readMonths(db: Db): MonthTotals[] {
  const rows = db.prepare("SELECT id, month AS key, progress FROM sessions WHERE status = 'completed' ORDER BY month").all() as Array<{ id: string; key: SessionKey; progress: string }>;
  const months = new Map<Month, MonthTotals>();
  for (const { id, key, progress } of rows) {
    const { from, before } = outsideDates(db, key);
    const { cents } = db.prepare(`SELECT coalesce(sum(amount_cents), 0) AS cents FROM payments
      WHERE session_id = ? OR (session_id IS NULL AND paid_on >= ? AND paid_on < ?)`).get(id, from, before) as { cents: Cents };
    const { finished } = JSON.parse(progress) as { finished?: FinishedMonth };
    const month = monthOf(key);
    months.set(month, {
      month, paidCents: (months.get(month)?.paidCents ?? 0) + cents, savedCents: finished ? sum(finished.goals.map((g) => g.balanceCents)) : null,
      owedCents: finished ? sum(finished.cards.map((c) => c.balanceCents)) : null,
    });
  }
  return [...months.values()];
}

export function readReport(db: Db, month: SessionKey): Report {
  const row = db.prepare("SELECT id, progress FROM sessions WHERE month = ? AND status = 'completed'").get(month) as { id: string; progress: string } | undefined;
  if (!row) throw new UserError('There is no finished session for that month', 404);
  const { finished } = JSON.parse(row.progress) as { finished?: FinishedMonth };
  const paid = (where: string, ...values: string[]) => db.prepare(`SELECT CASE WHEN p.bill_id IS NOT NULL THEN 'bill:' || p.bill_id WHEN p.card_id IS NOT NULL THEN 'card:' || p.card_id END AS key,
    p.label, p.amount_cents AS amountCents, p.from_fund_cents AS fromFundCents, p.source, CASE WHEN p.account_id <> @billsFrom AND p.amount_cents > p.from_fund_cents THEN a.name END AS account, p.paid_on AS paidOn, who.name AS paidBy, p.confirmation, p.note
    FROM payments p JOIN people who ON who.id = p.paid_by LEFT JOIN accounts a ON a.id = p.account_id WHERE ${where} ORDER BY p.paid_on, p.rowid`).all(...values, { billsFrom: billAccount(db)?.id ?? null }) as Paid[];
  const { from, before } = outsideDates(db, month);
  return {
    month, summary: finished ?? null, payments: paid('p.session_id = ?', row.id),
    otherPayments: paid('p.session_id IS NULL AND p.paid_on >= ? AND p.paid_on < ?', from, before),
  };
}
