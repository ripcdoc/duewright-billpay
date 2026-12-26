import { assertCents, assertNotNegative, sum } from './cents.ts';
import type { Cents } from './cents.ts';
import { dateInMonth } from './dates.ts';
import type { Month } from './dates.ts';
import type { Bill, Card, Fund } from './model.ts';
import { contributionsFor, effectOfSavingLess } from './savings.ts';
import { duesInSession, amountDue, billsDueInSession, isPausedOn } from './schedule.ts';

/** A plan only controls money left after protected items, so it has no setting for bills or card minimums. */
export type PlanSettings = {
  livingCents: Cents;
  holidayCents: Cents;
  unexpectedCents: Cents;
  emergencyCents: Cents;
  /** A fixed amount, or whatever is left. */
  extraCard: { mode: 'fixed'; cents: Cents } | { mode: 'rest' };
};

/** Applies one month's changes without touching the saved plan. Unknown settings are ignored. */
export function effectivePlan(plan: PlanSettings, override: Partial<PlanSettings> = {}): PlanSettings {
  const result: PlanSettings = {
    livingCents: override.livingCents ?? plan.livingCents,
    holidayCents: override.holidayCents ?? plan.holidayCents,
    unexpectedCents: override.unexpectedCents ?? plan.unexpectedCents,
    emergencyCents: override.emergencyCents ?? plan.emergencyCents,
    extraCard: override.extraCard ?? plan.extraCard,
  };
  assertNotNegative(result.livingCents, 'Living money');
  assertNotNegative(result.holidayCents, 'Holiday set-aside');
  assertNotNegative(result.unexpectedCents, 'Unexpected expenses');
  assertNotNegative(result.emergencyCents, 'Emergency fund');
  if (result.extraCard.mode === 'fixed') assertNotNegative(result.extraCard.cents, 'Extra card payment');
  return result;
}

/** Steps in the order money is assigned. */
export const STEPS = [
  'survival', 'required', 'saveAhead', 'flexible', 'living', 'holiday', 'unexpected', 'extraCard',
] as const;
export type Step = (typeof STEPS)[number];

/** Survival bills, required bills with card minimums, and save-ahead: these must be covered. */
const MUST_COVER: readonly Step[] = ['survival', 'required', 'saveAhead'];

export type Line = {
  step: Step;
  kind: 'bill' | 'cardMinimum' | 'cardExtra' | 'fund' | 'living';
  refId: string | null;
  label: string;
  /** Needed from this month's money, after savings for the item are used. */
  neededCents: Cents;
  assignedCents: Cents;
  unfundedCents: Cents;
  /** Comes out of savings already set aside for this bill. */
  fromSavingsCents: Cents;
  /** Paid from somewhere the app does not budget. */
  outsideCents: Cents;
};

export type AllocationInput = {
  session: Month;
  billDay: number;
  checkingCents: Cents;
  /** Earlier payments that have not left the account yet. */
  unclearedCents: Cents;
  bills: Bill[];
  cards: Card[];
  funds: Fund[];
  plan: PlanSettings;
  /** Which card gets extra money first. Highest APR unless the household chose otherwise. */
  cardOrder?: CardOrder;
  /** Bill id to a smaller save-ahead amount that a person has confirmed after seeing the effect. */
  confirmedSaveAhead?: Record<string, Cents>;
};

export type Allocation = {
  moneyInCents: Cents;
  lines: Line[];
  byStep: Record<Step, Cents>;
  leftCents: Cents;
  /** Exactly how much more is needed to cover every survival, required and save-ahead item. */
  shortfallCents: Cents;
  /** Every item that money did not fully reach, in any step. */
  unfunded: Line[];
  /** Total to move into each account: save-ahead, holiday, unexpected and emergency money. */
  transfers: Record<string, Cents>;
  /** Save-ahead amounts below what is needed, and what that does to later months. */
  savingLess: Array<ReturnType<typeof effectOfSavingLess> & {
    billId: string; neededCents: Cents; assignedCents: Cents; confirmed: boolean;
  }>;
};

type Need = Omit<Line, 'assignedCents' | 'unfundedCents'>;

const need = (step: Step, kind: Line['kind'], refId: string | null, label: string, neededCents: Cents): Need =>
  ({ step, kind, refId, label, neededCents, fromSavingsCents: 0, outsideCents: 0 });

function billNeed(bill: Bill, funds: Fund[], dues: number): Need {
  const amount = amountDue(bill) * dues;
  const saved = funds.find((f) => f.billId === bill.id)?.balanceCents ?? 0;
  const fromSavingsCents = Math.min(saved, amount);
  const rest = amount - fromSavingsCents;
  const outsideCents = bill.paidFrom === 'other' ? rest : 0;
  return { ...need(bill.priority, 'bill', bill.id, bill.name, rest - outsideCents), fromSavingsCents, outsideCents };
}

/** Assigns one month's money in order. Every item appears in the result, funded or not. */
export function allocate(input: AllocationInput): Allocation {
  const { session, billDay, funds } = input;
  assertCents(input.checkingCents, 'Checking balance');
  assertNotNegative(input.unclearedCents, 'Uncleared payments');
  const plan = effectivePlan(input.plan);
  const moneyInCents = input.checkingCents - input.unclearedCents;
  const sessionDate = dateInMonth(session, billDay);

  const billNeeds = billsDueInSession(input.bills, session, billDay).map((b) => billNeed(b, funds, duesInSession(b, session, billDay).length));

  const cards = input.cards.filter((c) => c.notPaying?.mode !== 'none' && !isPausedOn(c.notPaying, sessionDate));

  const contributions = contributionsFor(input.bills, funds, session, billDay);
  const chosenFor = (billId: string, fullCents: Cents) => {
    const chosen = input.confirmedSaveAhead?.[billId];
    if (chosen === undefined) return fullCents;
    assertNotNegative(chosen, 'Chosen save-ahead amount');
    return Math.min(chosen, fullCents);
  };

  const emergency = funds.find((f) => f.kind === 'emergency');
  const emergencyRoom = emergency?.targetCents == null
    ? Infinity
    : Math.max(0, emergency.targetCents - emergency.balanceCents);
  const fundId = (kind: Fund['kind']) => funds.find((f) => f.kind === kind)?.id ?? null;

  const needs: Need[] = [
    ...billNeeds.filter((n) => n.step === 'survival'),
    ...billNeeds.filter((n) => n.step === 'required'),
    ...cards.map((c) => need('required', 'cardMinimum', c.id, c.name, cardMinimum(c))),
    // Soonest due first, so if money runs out the bill furthest away waits.
    ...contributions.map((c) => need('saveAhead', 'fund', c.billId, c.label, chosenFor(c.billId, c.amountCents))),
    ...billNeeds.filter((n) => n.step === 'flexible'),
    need('living', 'living', null, 'Living money', plan.livingCents),
    need('holiday', 'fund', fundId('holiday'), 'Holiday or special set-aside', plan.holidayCents),
    need('unexpected', 'fund', fundId('unexpected'), 'Unexpected expenses', plan.unexpectedCents),
    need('unexpected', 'fund', fundId('emergency'), 'Emergency fund', Math.min(plan.emergencyCents, emergencyRoom)),
  ];

  let remaining = Math.max(0, moneyInCents);
  const assign = (n: Need): Line => {
    const assignedCents = Math.min(n.neededCents, remaining);
    remaining -= assignedCents;
    return { ...n, assignedCents, unfundedCents: n.neededCents - assignedCents };
  };
  const lines = needs.map(assign);

  const extra = plan.extraCard.mode === 'rest' ? remaining : plan.extraCard.cents;
  const inOrder = extraCardOrder(cards, input.cardOrder);
  const wanted = extraForCards(inOrder, extra, remaining);
  const given = extraForCards(inOrder, Math.min(extra, remaining));
  for (const card of inOrder) {
    const [neededCents, assignedCents] = [wanted[card.id]!, given[card.id]!];
    if (neededCents > 0) lines.push({ ...need('extraCard', 'cardExtra', card.id, card.name, neededCents), assignedCents, unfundedCents: neededCents - assignedCents });
  }

  const byStep = Object.fromEntries(
    STEPS.map((s) => [s, sum(lines.filter((l) => l.step === s).map((l) => l.assignedCents))]),
  ) as Record<Step, Cents>;
  const mustCover = sum(lines.filter((l) => MUST_COVER.includes(l.step)).map((l) => l.neededCents));

  const transfers: Record<string, Cents> = {};
  for (const line of lines.filter((l) => l.kind === 'fund' && l.assignedCents > 0)) {
    const target = funds.find((f) => (line.step === 'saveAhead' ? f.billId : f.id) === line.refId);
    if (target) transfers[target.accountId] = (transfers[target.accountId] ?? 0) + line.assignedCents;
  }
  const savingLess: Allocation['savingLess'] = [];
  for (const c of contributions) {
    const line = lines.find((l) => l.step === 'saveAhead' && l.refId === c.billId)!;
    if (line.assignedCents < c.amountCents) {
      savingLess.push({
        billId: c.billId, neededCents: c.amountCents, assignedCents: line.assignedCents,
        confirmed: input.confirmedSaveAhead?.[c.billId] !== undefined && line.unfundedCents === 0,
        ...effectOfSavingLess(c, line.assignedCents),
      });
    }
  }

  return {
    moneyInCents, lines, byStep, transfers, savingLess,
    leftCents: moneyInCents - sum(lines.map((l) => l.assignedCents)),
    shortfallCents: Math.max(0, mustCover - moneyInCents),
    unfunded: lines.filter((l) => l.unfundedCents > 0),
  };
}

/** The smallest payment a card needs now, allowing for a choice to pay only part. */
export function cardMinimum(c: Card): Cents {
  assertNotNegative(c.minimumCents, 'Card minimum');
  const due = c.notPaying?.mode === 'part' ? c.notPaying.partCents ?? 0 : c.minimumCents;
  return Math.min(due, Math.max(0, c.balanceCents));
}

export type CardOrder = 'apr' | 'smallest';
/** The order extra money goes to cards. A card with a chosen part payment gets nothing extra. */
export const extraCardOrder = (cards: Card[], order: CardOrder = 'apr'): Card[] => cards
  .filter((c) => c.notPaying?.mode !== 'part')
  .sort((a, b) => (order === 'smallest' ? a.balanceCents - b.balanceCents : 0) || (b.aprBasisPoints ?? -1) - (a.aprBasisPoints ?? -1));

/**
 * Shares extra money between cards, on top of their minimums. `cards` come in the order they get it.
 * First, each statement that can be paid in full is, because that avoids interest. Then the rest goes to one card at a time.
 * `available` is what there really is, which can be less than the plan's extra amount.
 */
export function extraForCards(cards: Card[], extra: Cents, available = extra): Record<string, Cents> {
  const result: Record<string, Cents> = Object.fromEntries(cards.map((c) => [c.id, 0]));
  let left = extra;
  for (const c of cards) {
    const toStatement = Math.min(c.statementCents ?? 0, c.balanceCents) - cardMinimum(c);
    if (toStatement <= 0 || toStatement > left || toStatement > available - (extra - left)) continue;
    result[c.id] = toStatement;
    left -= toStatement;
  }
  for (const c of cards) {
    const more = Math.min(left, Math.max(0, c.balanceCents - cardMinimum(c) - result[c.id]!));
    result[c.id]! += more;
    left -= more;
  }
  return result;
}

/** How each step differs from another plan's result, usually Normal. */
export const differenceByStep = (result: Allocation, baseline: Allocation): Record<Step, Cents> =>
  Object.fromEntries(STEPS.map((s) => [s, result.byStep[s] - baseline.byStep[s]])) as Record<Step, Cents>;
