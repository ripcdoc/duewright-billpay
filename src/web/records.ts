import { formatMoney, sum } from '../money/index.ts';

type Place = {
  amountCents: number; fromFundCents: number;
  /** `other` is an account that is not in Duewright. */
  source: string;
  /** The savings account that `fromFundCents` came out of. null for payments from before that was kept. */
  savings: string | null;
  /** The checking account for the rest. A payment from before this was kept counts as from the usual one. null when nobody has said which that is. */
  account: string | null;
};
/** Where a payment came from, in words that follow "paid from". */
export function placeOf(p: Place): string {
  const savings = p.savings ?? 'savings';
  const rest = p.source === 'other' ? 'an untracked account' : p.account ?? 'checking';
  if (p.fromFundCents === 0) return rest;
  return p.fromFundCents >= p.amountCents ? savings : `${savings} (${formatMoney(p.fromFundCents)}) and ${rest} (${formatMoney(p.amountCents - p.fromFundCents)})`;
}

export type Paid = Place & {
  id: string; key: string | null; label: string; paidOn: string; paidBy: string; confirmation: string | null; note: string | null;
  /** See `paidFromOf` on the server. null when nobody has said which account usually pays. */
  paidFrom: string | null;
  cleared: number; month: string | null; payerId: string;
  /** 1 when it is in the session that is open now. */
  inOpenSession: number;
};

const squash = (text: string) => text.toLowerCase().replace(/[$,]/g, '');
/** Every word typed must be somewhere in the payment: its name, amount, date, person, account, confirmation number or note. */
export function findPayments(rows: Paid[], words: string, from: string, to: string): Paid[] {
  const wanted = squash(words).split(/\s+/).filter(Boolean);
  return rows.filter((p) => {
    const text = squash([p.label, (p.amountCents / 100).toFixed(2), p.paidOn, p.paidBy, placeOf(p), p.confirmation, p.note].filter(Boolean).join(' '));
    return (!from || p.paidOn >= from) && (!to || p.paidOn <= to) && wanted.every((w) => text.includes(w));
  });
}

export type YearTotal = { key: string | null; label: string; cents: number; times: number };
/** What each biller got in one calendar year, by the date paid. A renamed bill counts as one, under its newest name. Newest payment first in `rows`. */
export function yearTotals(rows: Paid[], year: string): YearTotal[] {
  const totals = new Map<string, YearTotal>();
  for (const p of rows.filter((r) => r.paidOn.startsWith(`${year}-`))) {
    const group = p.key ?? `one-off:${p.label.trim().toLowerCase()}`;
    const t = totals.get(group) ?? { key: p.key, label: p.label, cents: 0, times: 0 };
    totals.set(group, { ...t, cents: t.cents + p.amountCents, times: t.times + 1 });
  }
  return [...totals.values()].sort((a, b) => b.cents - a.cents);
}

/** What one biller got in each month of a year, by the date paid. null means nothing was recorded, which is not the same as zero. */
export const monthsOf = (rows: Paid[], key: string, year: string): Array<number | null> => Array.from({ length: 12 }, (_, i) => {
  const paid = rows.filter((p) => p.key === key && p.paidOn.startsWith(`${year}-${String(i + 1).padStart(2, '0')}`));
  return paid.length ? sum(paid.map((p) => p.amountCents)) : null;
});
export const yearsOf = (rows: Paid[]) => [...new Set(rows.map((p) => p.paidOn.slice(0, 4)))].sort().reverse();
