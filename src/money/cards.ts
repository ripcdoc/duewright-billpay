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
  const due = activeCardDue(card);
  if (due === null || card.dueDay === null || amountCents <= 0 || amountCents < cardMinimum(card)) return card.nextDue;
  const dealtWith = dateInMonth(addMonths(monthOf(due), -1), card.dueDay);
  return paidOn > dealtWith ? cardDuePaid(card, paidOn) : card.nextDue;
}

/** Whether this session pays the card's minimum. Once a month, every card is. With more paydays, each is paid at the last one on or before its due date. */
export function isCardInSession(card: Card, session: SessionKey, schedule: PaySchedule): boolean {
  if (isMonthly(schedule)) return true;
  if (card.dueDay === null) return isFirstOfMonth(session, schedule);
  const due = activeCardDue(card);
  return due !== null && payingSession(due, schedule) <= session;
}
/** For a payday that does not pay this card's minimum: it can still get extra money. */
export const withoutMinimum = (card: Card): Card => ({ ...card, minimumCents: 0 });
