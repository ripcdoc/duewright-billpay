import type { Cents } from './cents.ts';
import { addDays, addMonths, dateInMonth, monthOf } from './dates.ts';
import type { ISODate } from './dates.ts';
import type { Card } from './model.ts';
import { isFirstOfMonth, isMonthly, payingSession } from './paydays.ts';
import type { PaySchedule, SessionKey } from './paydays.ts';
import { cardMinimum } from './plan.ts';

/** The first day on or after `date` that a card with this due day is due. */
export function cardDueFrom(dueDay: number, date: ISODate): ISODate {
  const due = dateInMonth(monthOf(date), dueDay);
  return due >= date ? due : dateInMonth(addMonths(monthOf(date), 1), dueDay);
}

/** The due date that counts, or null when nothing is owed, no day is known, or it is not being paid. */
export function activeCardDue(card: Card): ISODate | null {
  if (card.dueDay === null || card.nextDue === null || card.balanceCents <= 0 || card.notPaying?.mode === 'none') return null;
  const until = card.notPaying?.mode === 'paused' ? card.notPaying.until : undefined;
  return until !== undefined && card.nextDue < until ? cardDueFrom(card.dueDay, until) : card.nextDue;
}

/** The next due date once the current one is paid. Months missed before `on` are not owed one by one, unlike bills: a card asks once. */
export function cardDuePaid(card: Card, on: ISODate): ISODate | null {
  const due = activeCardDue(card);
  if (due === null || card.dueDay === null) return card.nextDue;
  const after = addDays(due, 1);
  return cardDueFrom(card.dueDay, on > after ? on : after);
}

/**
 * The next due date after a payment. A payment made on or before the due date already dealt with, or below
 * the minimum, leaves it alone, so paying extra twice in one month cannot hide the next month's date.
 */
export function cardDueAfterPayment(card: Card, amountCents: Cents, paidOn: ISODate): ISODate | null {
  return amountCents > 0 && amountCents >= cardMinimum(card) && countsAsMinimum(card, paidOn) ? cardDuePaid(card, paidOn) : card.nextDue;
}
/** Whether money paid on this day goes toward the minimum that is due next. Otherwise it is extra. */
export function countsAsMinimum(card: Card, paidOn: ISODate): boolean {
  const due = activeCardDue(card);
  return due !== null && card.dueDay !== null && paidOn > dateInMonth(addMonths(monthOf(due), -1), card.dueDay);
}

/**
 * A card after a payment. When less than the minimum was paid and the rest is still owed, the due date stays and the payment is noted against it.
 * `restOwed` false means the smaller amount was all that was due. `inSession` is for a card with no due day: the session asks for its minimum.
 */
export function cardAfterPayment(card: Card, amountCents: Cents, paidOn: ISODate, restOwed: boolean | undefined, inSession: boolean) {
  const least = cardMinimum(card);
  const part = card.partPaidCents ?? 0;
  if (amountCents > 0 && amountCents < least && restOwed === true && (inSession || countsAsMinimum(card, paidOn))) {
    return { nextDue: card.nextDue, partPaidCents: part + amountCents, restIsOwed: true };
  }
  const met = amountCents >= least || restOwed === false;
  const nextDue = met && amountCents > 0 ? cardDueAfterPayment(card, Math.max(amountCents, least), paidOn) : card.nextDue;
  return { nextDue, partPaidCents: met && (inSession || card.dueDay === null || nextDue !== card.nextDue) ? 0 : part, restIsOwed: false };
}

/** Whether this session pays the card's minimum. Once a month, every card is. With more paydays, each is paid at the last one on or before its due date. */
export function isCardInSession(card: Card, session: SessionKey, schedule: PaySchedule): boolean {
  if (isMonthly(schedule)) return true;
  if (card.dueDay === null) return isFirstOfMonth(session, schedule);
  const due = activeCardDue(card);
  return due !== null && payingSession(due, schedule) <= session;
}
/** For a payday that does not pay this card's minimum: it can still get extra money. */
export const withoutMinimum = (card: Card): Card => ({ ...card, minimumCents: 0, partPaidCents: 0 });
