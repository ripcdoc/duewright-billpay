import { sum } from './cents.ts';
import type { Cents } from './cents.ts';
import type { ISODate, Month } from './dates.ts';
import type { Bill, Card, Fund } from './model.ts';
import { cardMinimum, extraCardOrder } from './plan.ts';
import type { Allocation, CardOrder, PlanSettings } from './plan.ts';
import { activeDue, amountDue, duesInSession } from './schedule.ts';

/** One thing to pay in a session. Fixed when the plan is agreed, so later changes cannot drop it. */
export type SessionItem = {
  key: string;
  kind: 'bill' | 'card';
  refId: string;
  label: string;
  /** The whole amount expected. For a card, its minimum. */
  plannedCents: Cents;
  /** Kept for it out of this month's money. */
  reservedCents: Cents;
  fromSavingsCents: Cents;
  outsideCents: Cents;
  /** What this month's money did not reach. */
  shortCents: Cents;
  dues: ISODate[];
};
export type SessionTransfer = { accountId: string; totalCents: Cents; lines: Array<{ fundId: string; label: string; cents: Cents }> };
export type SessionPlan = {
  moneyInCents: Cents;
  livingCents: Cents;
  extraCard: PlanSettings['extraCard'];
  items: SessionItem[];
  transfers: SessionTransfer[];
};

/** Turns an agreed month into the list of things to do: bills, then cards in the order they get extra money, then transfers. */
export function sessionPlanFrom(
  allocation: Allocation, bills: Bill[], cards: Card[], funds: Fund[], settings: PlanSettings, session: Month, billDay: number, cardOrder?: CardOrder,
): SessionPlan {
  const items = allocation.lines.flatMap((l): SessionItem[] => {
    if (l.kind !== 'bill' && l.kind !== 'cardMinimum') return [];
    const kind = l.kind === 'bill' ? 'bill' : 'card';
    const bill = kind === 'bill' ? bills.find((b) => b.id === l.refId) : undefined;
    // A card with nothing owed needs no step.
    if (kind === 'card' && !cards.some((c) => c.id === l.refId && c.balanceCents > 0)) return [];
    return [{
      key: `${kind}:${l.refId}`, kind, refId: l.refId!, label: l.label, plannedCents: l.neededCents + l.fromSavingsCents + l.outsideCents,
      reservedCents: l.assignedCents, fromSavingsCents: l.fromSavingsCents, outsideCents: l.outsideCents, shortCents: l.unfundedCents,
      dues: bill ? duesInSession(bill, session, billDay) : [],
    }];
  });
  const order = extraCardOrder(cards, cardOrder).map((c) => c.id);
  const rank = (i: SessionItem) => (i.kind === 'bill' ? -1 : order.includes(i.refId) ? order.indexOf(i.refId) : order.length);

  const transfers: SessionTransfer[] = [];
  for (const l of allocation.lines) {
    if (l.kind !== 'fund' || l.assignedCents === 0) continue;
    const fund = funds.find((f) => (l.step === 'saveAhead' ? f.billId : f.id) === l.refId);
    if (!fund) continue;
    let transfer = transfers.find((t) => t.accountId === fund.accountId);
    if (!transfer) transfers.push((transfer = { accountId: fund.accountId, totalCents: 0, lines: [] }));
    transfer.totalCents += l.assignedCents;
    transfer.lines.push({ fundId: fund.id, label: fund.label, cents: l.assignedCents });
  }
  return {
    moneyInCents: allocation.moneyInCents, livingCents: allocation.byStep.living, extraCard: settings.extraCard,
    items: [...items].sort((a, b) => rank(a) - rank(b)), transfers,
  };
}

export type Outcome = { status: 'pending' | 'skipped' | 'paid' | 'notPaying'; paidCents: Cents; fromCheckingCents: Cents };

/**
 * What is really left once real amounts replace estimates, and what to suggest for each card.
 * Money for a skipped bill stays reserved, because it is still owed. Below zero means the rest is not covered.
 */
export function sessionMoney(input: {
  plan: SessionPlan;
  outcomes: Record<string, Outcome>;
  transfersSkipped: string[];
  /** One-offs paid from checking since the plan was agreed. */
  otherSpentCents: Cents;
  cards: Card[];
}) {
  const { plan, outcomes } = input;
  const outcome = (key: string): Outcome => outcomes[key] ?? { status: 'pending', paidCents: 0, fromCheckingCents: 0 };
  const used = sum(plan.items.map((i) => {
    const o = outcome(i.key);
    return o.status === 'paid' ? o.fromCheckingCents : o.status === 'notPaying' ? 0 : i.reservedCents;
  }));
  const setAside = sum(plan.transfers.filter((t) => !input.transfersSkipped.includes(t.accountId)).map((t) => t.totalCents));
  const leftCents = plan.moneyInCents - used - setAside - plan.livingCents - input.otherSpentCents;

  const extraPaid = sum(plan.items.filter((i) => i.kind === 'card' && outcome(i.key).status === 'paid')
    .map((i) => Math.max(0, outcome(i.key).paidCents - i.reservedCents)));
  let extra = Math.max(0, plan.extraCard.mode === 'rest' ? leftCents : Math.min(leftCents, plan.extraCard.cents - extraPaid));
  const suggested: Record<string, Cents> = {};
  for (const item of plan.items) {
    if (item.kind !== 'card' || outcome(item.key).status !== 'pending') continue;
    const card = input.cards.find((c) => c.id === item.refId);
    const room = !card || card.notPaying ? 0 : Math.max(0, card.balanceCents - cardMinimum(card));
    const more = Math.min(extra, room);
    extra -= more;
    suggested[item.key] = item.reservedCents + more;
  }
  return { leftCents, suggested };
}

/** What checking must still cover before the next deposit: bills already due, less what is saved for them. */
export function stillOwed(bills: Bill[], funds: Fund[], through: Month, billDay: number): Cents {
  return sum(bills.map((b) => {
    if (b.paidFrom === 'other' || activeDue(b) === null) return 0;
    return Math.max(0, amountDue(b) * duesInSession(b, through, billDay).length - (funds.find((f) => f.billId === b.id)?.balanceCents ?? 0));
  }));
}
