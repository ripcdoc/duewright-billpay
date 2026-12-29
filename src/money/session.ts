import { sum } from './cents.ts';
import type { Cents } from './cents.ts';
import { isCardInSession, withoutMinimum } from './cards.ts';
import type { ISODate } from './dates.ts';
import type { Bill, Card, Fund } from './model.ts';
import { extraCardOrder, extraForCards } from './plan.ts';
import { sessionDay } from './paydays.ts';
import type { PaySchedule, SessionKey } from './paydays.ts';
import type { Allocation, CardOrder, PlanSettings } from './plan.ts';
import { activeDue, duesInSession, isPausedOn, owedFor } from './schedule.ts';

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
  /** A card whose minimum belongs to another payday. It is only here in case it gets extra money. */
  extraOnly?: boolean;
};
export type SessionTransfer = { accountId: string; totalCents: Cents; lines: Array<{ fundId: string; label: string; cents: Cents }> };
export type SessionPlan = {
  moneyInCents: Cents;
  livingCents: Cents;
  /** Left in checking for later paydays, and what of that this money did not reach. Missing in sessions begun before 0.16. */
  heldCents?: Cents;
  heldShortCents?: Cents;
  /** Set aside for holidays, the unexpected or emergencies, with no savings item to put it in. It stays in checking. Missing in sessions begun before 0.17. */
  noPlaceCents?: Cents;
  extraCard: PlanSettings['extraCard'];
  items: SessionItem[];
  transfers: SessionTransfer[];
};

/** Turns an agreed month into the list of things to do: bills, then cards in the order they get extra money, then transfers. */
export function sessionPlanFrom(
  allocation: Allocation, bills: Bill[], cards: Card[], funds: Fund[], settings: PlanSettings, session: SessionKey, schedule: PaySchedule, cardOrder?: CardOrder,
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
      dues: bill ? duesInSession(bill, session, schedule) : [],
    }];
  });
  for (const c of cards) {
    if (c.balanceCents <= 0 || c.notPaying?.mode === 'none' || c.notPaying?.mode === 'part' || isPausedOn(c.notPaying, sessionDay(session, schedule))) continue;
    if (isCardInSession(c, session, schedule)) continue;
    items.push({ key: `card:${c.id}`, kind: 'card', refId: c.id, label: c.name, plannedCents: 0, reservedCents: 0, fromSavingsCents: 0, outsideCents: 0, shortCents: 0, dues: [], extraOnly: true });
  }
  const order = extraCardOrder(cards, cardOrder).map((c) => c.id);
  const rank = (i: SessionItem) => (i.kind === 'bill' ? -1 : order.includes(i.refId) ? order.indexOf(i.refId) : order.length);

  const transfers: SessionTransfer[] = [];
  let noPlaceCents = 0;
  for (const l of allocation.lines) {
    if (l.kind !== 'fund' || l.assignedCents === 0) continue;
    const fund = funds.find((f) => (l.step === 'saveAhead' ? f.billId : f.id) === l.refId);
    if (!fund) {
      noPlaceCents += l.assignedCents;
      continue;
    }
    let transfer = transfers.find((t) => t.accountId === fund.accountId);
    if (!transfer) transfers.push((transfer = { accountId: fund.accountId, totalCents: 0, lines: [] }));
    transfer.totalCents += l.assignedCents;
    transfer.lines.push({ fundId: fund.id, label: fund.label, cents: l.assignedCents });
  }
  return {
    moneyInCents: allocation.moneyInCents, livingCents: allocation.byStep.living, heldCents: allocation.byStep.nextPayday,
    heldShortCents: sum(allocation.lines.filter((l) => l.kind === 'hold').map((l) => l.unfundedCents)), noPlaceCents, extraCard: settings.extraCard,
    items: [...items].sort((a, b) => rank(a) - rank(b)), transfers,
  };
}

export type Outcome = {
  /**
   * 'part' is a bill, or a card's minimum, with something paid and the rest still owed.
   * 'notDue' is an unpaid bill whose date was moved past this session, or a card that owes nothing any more.
   */
  status: 'pending' | 'skipped' | 'paid' | 'part' | 'notPaying' | 'notDue';
  paidCents: Cents;
  fromCheckingCents: Cents;
  /** Only for a bill that is partly paid: what is left of it in this session, other dates too, still needs from checking. */
  openCents?: Cents;
  /** Only for an unpaid item: what it needs from this month's money now. It differs from the plan when the bill or card was changed since. */
  needCents?: Cents;
};

/** What an unpaid item needs beyond what the plan counted on. */
const moreThanPlanned = (i: Pick<SessionItem, 'reservedCents' | 'shortCents'>, o: Outcome): Cents =>
  (o.needCents === undefined ? 0 : Math.max(0, o.needCents - i.reservedCents - i.shortCents));

/** What stays in checking for one item: all of it until it is dealt with, then only what is still owed. */
export function keptFor(i: Pick<SessionItem, 'reservedCents' | 'shortCents'>, o: Outcome): Cents {
  if (o.status === 'paid' || o.status === 'notPaying' || o.status === 'notDue') return 0;
  if (o.status !== 'part') return i.reservedCents;
  return o.openCents === undefined ? Math.max(0, i.reservedCents - o.fromCheckingCents) : o.openCents - Math.min(i.shortCents, o.openCents);
}

/**
 * What is really left once real amounts replace estimates, and what to suggest for each card.
 * Money for a skipped bill stays reserved, because it is still owed. Below zero means the rest is not covered.
 * What the month's money did not reach comes before extra card payments: first card minimums, then the unpaid bills.
 */
export function sessionMoney(input: {
  plan: SessionPlan;
  outcomes: Record<string, Outcome>;
  transfersSkipped: string[];
  /** One-offs paid from checking since the plan was agreed. */
  otherSpentCents: Cents;
  /** Needed by bills that joined this session after the plan was agreed. */
  addedCents?: Cents;
  cards: Card[];
}) {
  const { plan, outcomes } = input;
  const outcome = (key: string): Outcome => outcomes[key] ?? { status: 'pending', paidCents: 0, fromCheckingCents: 0 };
  const used = sum(plan.items.map((i) => {
    const o = outcome(i.key);
    return (o.status === 'paid' || o.status === 'part' ? o.fromCheckingCents : 0) + keptFor(i, o);
  }));
  const setAside = sum(plan.transfers.filter((t) => !input.transfersSkipped.includes(t.accountId)).map((t) => t.totalCents));
  const leftCents = plan.moneyInCents - used - setAside - plan.livingCents - (plan.heldCents ?? 0) - (plan.noPlaceCents ?? 0) - input.otherSpentCents;

  const extraPaid = sum(plan.items.filter((i) => i.kind === 'card' && outcome(i.key).status === 'paid')
    .map((i) => Math.max(0, outcome(i.key).paidCents - i.plannedCents)));
  const pending = plan.items.filter((i) => i.kind === 'card' && outcome(i.key).status === 'pending');
  let free = Math.max(0, leftCents);
  const topUps: Record<string, Cents> = {};
  for (const i of pending) {
    topUps[i.key] = Math.min(i.shortCents + moreThanPlanned(i, outcome(i.key)), free);
    free -= topUps[i.key]!;
  }
  /** Still owed now, or needed by a later payday, with no money kept for it. */
  const heldBackCents = (plan.heldShortCents ?? 0) + (input.addedCents ?? 0) + sum(plan.items.map((i) => {
    const o = outcome(i.key);
    if (o.openCents !== undefined) return Math.min(i.shortCents, o.openCents);
    if (o.status === 'part') return Math.max(0, i.reservedCents + i.shortCents - Math.max(o.fromCheckingCents, i.reservedCents));
    return o.status === 'skipped' || (o.status === 'pending' && i.kind === 'bill') ? i.shortCents + moreThanPlanned(i, o) : 0;
  }));
  free = Math.max(0, free - heldBackCents);
  const extra = Math.max(0, plan.extraCard.mode === 'rest' ? free : Math.min(free, plan.extraCard.cents - extraPaid));
  const extras = extraForCards(pending.flatMap((i) => {
    const card = input.cards.find((c) => c.id === i.refId && c.notPaying?.mode !== 'part');
    return card ? [i.extraOnly ? withoutMinimum(card) : card] : [];
  }), extra);
  const owed = (i: SessionItem) => input.cards.find((c) => c.id === i.refId)?.balanceCents ?? Infinity;
  const suggested: Record<string, Cents> = Object.fromEntries(pending.map((i) => [i.key, Math.min(owed(i), i.reservedCents + topUps[i.key]! + (extras[i.refId] ?? 0))]));
  return { leftCents, heldBackCents, suggested };
}

/** The transfers still worth making. A bill that ended, or is no longer saved for, drops out. What was really moved stays. */
export function liveTransfers(plan: SessionPlan, done: (accountId: string) => boolean, bills: Bill[], funds: Fund[], day: ISODate): SessionTransfer[] {
  const isWanted = (fundId: string) => {
    const billId = funds.find((f) => f.id === fundId)?.billId;
    const bill = bills.find((b) => b.id === billId);
    return !bill || (bill.saveAhead && activeDue(bill) !== null && !isPausedOn(bill.notPaying, day));
  };
  return plan.transfers.flatMap((t) => {
    if (done(t.accountId)) return [t];
    const lines = t.lines.filter((l) => isWanted(l.fundId));
    return lines.length ? [{ ...t, lines, totalCents: sum(lines.map((l) => l.cents)) }] : [];
  });
}

/** What checking must still cover before the next deposit: bills already due, less what is saved for them. */
export function stillOwed(bills: Bill[], funds: Fund[], through: SessionKey, schedule: PaySchedule): Cents {
  return sum(bills.map((b) => {
    if (b.paidFrom === 'other' || activeDue(b) === null) return 0;
    return Math.max(0, owedFor(b, duesInSession(b, through, schedule).length) - (funds.find((f) => f.billId === b.id)?.balanceCents ?? 0));
  }));
}
