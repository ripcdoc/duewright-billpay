import { sum } from './cents.ts';
import type { Cents } from './cents.ts';
import { addMonths } from './dates.ts';
import type { ISODate, Month } from './dates.ts';
import type { Card } from './model.ts';
import { cardMinimum, extraCardOrder, nextMonths } from './plan.ts';
import type { CardOrder } from './plan.ts';
import { isPausedOn } from './schedule.ts';

/** After this long the answer is "not at this rate". */
export const PAYOFF_LIMIT_MONTHS = 600;
const TOO_LARGE = 1e13;

export type Payoff = {
  /** null when it is not paid off within the limit. */
  months: number | null;
  paidOffIn: Month | null;
  interestCents: Cents;
  cards: Array<{ cardId: string; name: string; paidOffIn: Month | null; interestCents: Cents }>;
};

/** One month of interest, as an estimate: card companies work it out daily. */
export const monthlyInterest = (balanceCents: Cents, aprBasisPoints: number): Cents => Math.round((balanceCents * aprBasisPoints) / 120_000);

/** Sorts out which cards an estimate can include. An unknown APR is never guessed. */
export function payoffCards(cards: Card[], today: ISODate) {
  const owing = cards.filter((c) => c.balanceCents > 0).map(nextMonths);
  const stopped = owing.filter((c) => c.notPaying?.mode === 'none' || isPausedOn(c.notPaying, today));
  const paying = owing.filter((c) => !stopped.includes(c));
  const counted = paying.filter((c) => c.aprBasisPoints !== null);
  return {
    counted, stopped, noApr: paying.filter((c) => c.aprBasisPoints === null),
    /** The minimum does not even cover the interest, so the balance grows unless more is paid. */
    growing: counted.filter((c) => c.aprBasisPoints! > 0 && cardMinimum(c) <= monthlyInterest(c.balanceCents, c.aprBasisPoints!)),
  };
}

/**
 * Follows the cards month by month: interest is added, every minimum is paid, and the rest goes to one card at a time.
 * The same total is paid every month, so money from a finished card moves on to the next. No new purchases or fees.
 */
export function payoff(cards: Card[], extraCents: Cents, order: CardOrder, first: Month): Payoff {
  const due = new Map(cards.map((c) => [c.id, cardMinimum(c)]));
  const budget = sum(due.values()) + extraCents;
  let now = cards.map((c) => ({ ...c }));
  const done = new Map<string, Month>();
  const interest = new Map(cards.map((c) => [c.id, 0]));
  let months = 0;
  while (now.some((c) => c.balanceCents > 0) && months < PAYOFF_LIMIT_MONTHS && sum(now.map((c) => c.balanceCents)) < TOO_LARGE) {
    const month = addMonths(first, months);
    months += 1;
    let left = budget;
    const pay = (c: Card, cents: Cents) => {
      const paid = Math.min(cents, c.balanceCents, left);
      c.balanceCents -= paid;
      left -= paid;
      if (c.balanceCents === 0 && !done.has(c.id)) done.set(c.id, month);
    };
    now = now.map((c) => {
      const added = monthlyInterest(c.balanceCents, c.aprBasisPoints ?? 0);
      interest.set(c.id, interest.get(c.id)! + added);
      return { ...c, balanceCents: c.balanceCents + added };
    });
    for (const c of now) pay(c, due.get(c.id)!);
    for (const c of extraCardOrder(now, order)) pay(c, left);
  }
  const finished = now.every((c) => c.balanceCents === 0);
  return {
    months: finished ? months : null, paidOffIn: finished && months > 0 ? addMonths(first, months - 1) : null, interestCents: sum(interest.values()),
    cards: cards.map((c) => ({ cardId: c.id, name: c.name, paidOffIn: done.get(c.id) ?? null, interestCents: interest.get(c.id)! })),
  };
}
