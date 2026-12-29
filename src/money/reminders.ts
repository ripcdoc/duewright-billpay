import { addDays, addMonths, dateInMonth, daysBetween, monthOf } from './dates.ts';
import type { ISODate } from './dates.ts';
import { activeCardDue } from './cards.ts';
import type { Bill, Card, NotPaying } from './model.ts';
import { sessionDay } from './paydays.ts';
import type { PaySchedule, SessionKey } from './paydays.ts';
import { activeDue, dueAfter, isPausedOn } from './schedule.ts';

export const DEFAULT_LEAD_DAYS = { weekly: [1], monthly: [7], other: [60, 30, 7] } as const;
const BILL_DAY_LEAD = 3;
/** The twice-a-year savings account checkup, and how long it keeps reminding. */
const CHECKUP_MONTHS = [2, 8];
const CHECKUP_WINDOW_DAYS = 59;

/** Something new on a debt, such as court papers. It shows even when the debt itself is not being paid. */
export type DebtItem = { id: string; billId: string; title: string; deadline: ISODate; notes?: string | null; done: boolean };

/** A yearly or one-time job that is not a bill, such as an application to send in. */
export type Task = { id: string; name: string; notes: string | null; nextDue: ISODate | null; dueDay: number; everyMonths: number | null; leadDays: number };

export type Reminder = {
  kind: 'overdue' | 'due' | 'cardDue' | 'debtItem' | 'billDay' | 'checkup' | 'task' | 'review';
  refId: string;
  label: string;
  date: ISODate;
  daysLeft: number;
  /** The lead time that applies now. With refId and date, it identifies a reminder so it is sent once. */
  leadDays: number | null;
};

export function remindersFor(bills: Bill[], debtItems: DebtItem[], today: ISODate): Reminder[] {
  const reminders: Reminder[] = [];
  for (const bill of bills) {
    const due = activeDue(bill);
    if (due === null || isPausedOn(bill.notPaying, today)) continue;
    const base = { refId: bill.id, label: bill.name, date: due, daysLeft: daysBetween(today, due) };
    if (base.daysLeft < 0) {
      reminders.push({ ...base, kind: 'overdue', leadDays: null });
      continue;
    }
    const reached = bill.leadDays.filter((lead) => base.daysLeft <= lead);
    if (reached.length > 0) reminders.push({ ...base, kind: 'due', leadDays: Math.min(...reached) });
  }
  for (const item of debtItems.filter((i) => !i.done)) {
    reminders.push({
      kind: 'debtItem', refId: item.id, label: item.title, date: item.deadline,
      daysLeft: daysBetween(today, item.deadline), leadDays: null,
    });
  }
  return bySoonest(reminders);
}

/** Cards due soon, or past due. All cards share the usual reminder days for monthly bills. */
export function cardReminders(cards: Card[], leads: readonly number[], today: ISODate): Reminder[] {
  return cards.flatMap((card): Reminder[] => {
    const date = activeCardDue(card);
    if (date === null || isPausedOn(card.notPaying, today)) return [];
    const daysLeft = daysBetween(today, date);
    const reached = leads.filter((lead) => daysLeft <= lead);
    if (daysLeft >= 0 && reached.length === 0) return [];
    return [{ kind: 'cardDue', refId: card.id, label: card.name, date, daysLeft, leadDays: daysLeft < 0 ? null : Math.min(...reached) }];
  });
}

/** The first day of the latest checkup month, if it is recent enough to still matter. */
export function checkupDue(today: ISODate): ISODate | null {
  let month = monthOf(today);
  while (!CHECKUP_MONTHS.includes(Number(month.slice(5)))) month = addMonths(month, -1);
  const start = dateInMonth(month, 1);
  return daysBetween(start, today) <= CHECKUP_WINDOW_DAYS ? start : null;
}

/** Everything to remind about that is not a bill. */
export function otherReminders(input: {
  today: ISODate;
  schedule: PaySchedule;
  /** The session still to do, or null when there is nothing to pay yet or one is already open. */
  session: SessionKey | null;
  /** Accounts with the twice-a-year checkup, and when each was last checked. */
  checkups: Array<{ accountId: string; name: string; lastDone: ISODate | null }>;
  tasks: Task[];
  /** Only choices where someone asked to look again. */
  choices: Array<{ refId: string; label: string; notPaying: NotPaying }>;
}): Reminder[] {
  const { today } = input;
  const reminders: Reminder[] = [];
  const add = (kind: Reminder['kind'], refId: string, label: string, date: ISODate, lead: number) => {
    const daysLeft = daysBetween(today, date);
    if (daysLeft <= lead) reminders.push({ kind, refId, label, date, daysLeft, leadDays: lead });
  };
  if (input.session) add('billDay', 'billDay', 'Bill day', sessionDay(input.session, input.schedule), BILL_DAY_LEAD);
  const checkup = checkupDue(today);
  for (const a of input.checkups) {
    if (checkup && (a.lastDone === null || a.lastDone < checkup)) add('checkup', a.accountId, `Checkup: ${a.name}`, checkup, 0);
  }
  for (const t of input.tasks) if (t.nextDue !== null) add('task', t.id, t.name, t.nextDue, t.leadDays);
  for (const c of input.choices) {
    if (c.notPaying.reviewDate) add('review', c.refId, `Look again at ${c.label}`, c.notPaying.reviewDate, 0);
  }
  return bySoonest(reminders);
}

export const bySoonest = (reminders: Reminder[]): Reminder[] => [...reminders].sort((a, b) => a.daysLeft - b.daysLeft);

export type Snooze = { kind: string; refId: string; date: ISODate; until: ISODate };
/** A bill that turns overdue is still the same reminder, so putting it off lasts until the day someone chose. */
export const snoozeKind = (kind: string): string => (kind === 'overdue' ? 'due' : kind);
/** A snooze covers one due date only, so the next one reminds as usual. */
export const isSnoozed = (r: Reminder, snoozes: Snooze[], today: ISODate): boolean =>
  snoozes.some((s) => s.refId === r.refId && s.date === r.date && snoozeKind(s.kind) === snoozeKind(r.kind) && today < s.until);

/** A finished task comes back next time, or never if it was a one-time job. */
export function taskDone(task: Task, today: ISODate): ISODate | null {
  let next = task.nextDue && dueAfter(task, task.nextDue);
  while (next && next < addDays(today, 1)) next = dueAfter(task, next);
  return next;
}
