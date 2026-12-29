import type { Cents } from './cents.ts';
import { addDays, addMonths, dateInMonth, dayOf, daysBetween, monthOf } from './dates.ts';
import type { ISODate } from './dates.ts';

/** One payment of a bill, for the amount that was really paid. */
export type PricePaid = { paidOn: ISODate; cents: Cents };
/** `since` is when the lower amount was last normal, or for a clean jump, the first payment at the new price. */
export type PriceRise = { fromCents: Cents; toCents: Cents; since: ISODate; kind: 'jump' | 'year' | 'climb' };

/** Smaller rises are not worth a message: under 5%, or under $1. */
const isRise = (from: Cents, to: Cents) => to - from >= Math.max(1_00, Math.ceil(from * 0.05));
const middle = (values: Cents[]): Cents => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
/** A jump older than this is the normal price by now. */
const NEWS_DAYS = 365;
/** How far apart two payments may be and still count as "the same time last year". */
const SAME_TIME_DAYS = 20;
/** Payments for one month each come closer together than this, for each month the bill covers. */
const USUAL_GAP_DAYS = 45;

/**
 * Whether a regular bill has gone up, from its payments, oldest first. Three ways to tell, most certain first:
 * a steady price that jumped, more than at the same time last year, or four payments that each went up.
 * Heating and cooling bills swing with the seasons, so one high month is never enough.
 */
export function priceRise(payments: PricePaid[], everyMonths: number, today: ISODate): PriceRise | null {
  const paid = payments.filter((p) => p.cents > 0);
  const last = paid.at(-1);
  if (!last || daysBetween(last.paidOn, today) > NEWS_DAYS) return null;

  // A steady price that jumped. Bills that come rarely have fewer payments to compare.
  let start = paid.length - 1;
  while (start > 0 && paid[start - 1]!.cents === last.cents) start--;
  const steady = everyMonths >= 6 ? 1 : everyMonths >= 2 ? 2 : 3;
  const before = paid.slice(Math.max(0, start - steady), start);
  const from = before.at(-1)?.cents ?? 0;
  // One payment of exactly double or triple is somebody paying for two or three months at once. A second one, at the usual time, is a new price.
  const sure = last.cents % from !== 0 ? paid[start]
    : paid.slice(start + 1).find((p, i) => daysBetween(paid[start + i]!.paidOn, p.paidOn) < everyMonths * USUAL_GAP_DAYS);
  if (before.length === steady && before.every((p) => p.cents === from) && isRise(from, last.cents)
    && sure && daysBetween(sure.paidOn, today) <= NEWS_DAYS) {
    return { fromCents: from, toCents: last.cents, since: paid[start]!.paidOn, kind: 'jump' };
  }
  if (everyMonths >= 6) return null;

  // The last three, each against the same time a year earlier.
  const recent = paid.slice(-3);
  const yearAgo = recent.map((p) => {
    const then = dateInMonth(addMonths(monthOf(p.paidOn), -12), dayOf(p.paidOn));
    return paid.filter((q) => q.paidOn >= addDays(then, -SAME_TIME_DAYS) && q.paidOn <= addDays(then, SAME_TIME_DAYS))
      .sort((a, b) => Math.abs(daysBetween(then, a.paidOn)) - Math.abs(daysBetween(then, b.paidOn)))[0];
  });
  if (recent.length === 3 && yearAgo.every((p) => p !== undefined)) {
    const [then, now] = [middle(yearAgo.map((p) => p.cents)), middle(recent.map((p) => p.cents))];
    // With a year to compare, a climb inside the year is only the season.
    return isRise(then, now) ? { fromCents: then, toCents: now, since: yearAgo[0]!.paidOn, kind: 'year' } : null;
  }

  const four = paid.slice(-4);
  if (four.length === 4 && four.every((p, i) => i === 0 || p.cents > four[i - 1]!.cents) && isRise(four[0]!.cents, last.cents)) {
    return { fromCents: four[0]!.cents, toCents: last.cents, since: four[0]!.paidOn, kind: 'climb' };
  }
  return null;
}

/** What a monthly bill has really cost lately: the middle one of the last three payments. null until there are three. */
export function recentAmount(payments: PricePaid[]): Cents | null {
  const last = payments.filter((p) => p.cents > 0).slice(-3);
  return last.length === 3 ? middle(last.map((p) => p.cents)) : null;
}
