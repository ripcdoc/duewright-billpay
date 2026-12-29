import { assertCents, assertNotNegative, sum } from './cents.ts';
import type { Cents } from './cents.ts';
import { cardDueFrom, isCardInSession, withoutMinimum } from './cards.ts';
import { addDays } from './dates.ts';
import type { Bill, Card, Fund } from './model.ts';
import { isFirstOfMonth, isMonthly, sessionAfter, sessionDay, shareOfMonth } from './paydays.ts';
import type { PaySchedule, SessionKey } from './paydays.ts';
import { projectTo } from './project.ts';
import { contributionsFor, effectOfSavingLess } from './savings.ts';
import { duesInSession, billsDueInSession, isPausedOn, isWeekly, owedFor } from './schedule.ts';

/** A plan only controls money left after protected items, so it has no setting for bills or card minimums. */
export type PlanSettings = {
  livingCents: Cents;
  holidayCents: Cents;
  unexpectedCents: Cents;
  emergencyCents: Cents;
  /** A fixed amount, or whatever is left. */
  extraCard: { mode: 'fixed'; cents: Cents } | { mode: 'rest' };
};

/** A plan is written for a whole month. With several paydays, each one gets its share. */
export function planForSession(plan: PlanSettings, schedule: PaySchedule): PlanSettings {
  if (isMonthly(schedule)) return plan;
  const share = (cents: Cents) => shareOfMonth(cents, schedule);
  return {
    livingCents: share(plan.livingCents), holidayCents: share(plan.holidayCents), unexpectedCents: share(plan.unexpectedCents), emergencyCents: share(plan.emergencyCents),
    extraCard: plan.extraCard.mode === 'fixed' ? { mode: 'fixed', cents: share(plan.extraCard.cents) } : plan.extraCard,
  };
}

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
  'survival', 'required', 'saveAhead', 'flexible', 'living', 'nextPayday', 'holiday', 'unexpected', 'extraCard',
] as const;
export type Step = (typeof STEPS)[number];

/** Survival bills, required bills with card minimums, and save-ahead: these must be covered. */
const MUST_COVER: readonly Step[] = ['survival', 'required', 'saveAhead'];

export type Line = {
  step: Step;
  kind: 'bill' | 'cardMinimum' | 'cardExtra' | 'fund' | 'living' | 'hold';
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
  /** Only for a bill that comes every week or two: how many due dates this covers. */
  dates?: number;
};

export type AllocationInput = {
  session: SessionKey;
  schedule: PaySchedule;
  /** What a paycheck usually brings. Only with several paydays. Without it, nothing is held for later ones. */
  paycheckCents?: Cents | null;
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
  const amount = owedFor(bill, dues);
  const saved = funds.find((f) => f.billId === bill.id)?.balanceCents ?? 0;
  const fromSavingsCents = Math.min(saved, amount);
  const rest = amount - fromSavingsCents;
  const outsideCents = bill.paidFrom === 'other' ? rest : 0;
  return { ...need(bill.priority, 'bill', bill.id, bill.name, rest - outsideCents), fromSavingsCents, outsideCents, ...(isWeekly(bill) && { dates: dues }) };
}

const LOOK_AHEAD_DAYS = 31;
/**
 * What to leave in checking because the usual paychecks will not cover the paydays after this one.
 * It looks a month ahead, since with weekly pay the rent can need more than one paycheck before it.
 */
function holdForLater(input: AllocationInput, plan: PlanSettings): Cents {
  const { session, schedule, paycheckCents } = input;
  if (isMonthly(schedule) || !paycheckCents) return 0;
  const end = addDays(sessionDay(session, schedule), LOOK_AHEAD_DAYS);
  let ahead = { bills: input.bills, funds: input.funds };
  let [from, needed, most] = [session, 0, 0];
  let later = sessionAfter(session, schedule);
  for (let paychecks = 1; later <= end; paychecks++) {
    const at = later;
    const after = sessionAfter(at, schedule);
    ahead = projectTo(ahead.bills, ahead.funds, from, at, schedule);
    const { bills, funds } = ahead;
    const cards = input.cards.filter((c) => c.notPaying?.mode !== 'none' && !isPausedOn(c.notPaying, at)
      && (c.dueDay === null ? isFirstOfMonth(at, schedule) : cardDueFrom(c.dueDay, at) < after));
    needed += plan.livingCents + sum(cards.map((c) => cardMinimum(nextMonths(c)))) + sum(contributionsFor(bills, funds, at, schedule).map((c) => c.amountCents))
      + sum(billsDueInSession(bills, at, schedule).map((b) => billNeed(b, funds, duesInSession(b, at, schedule).length).neededCents));
    most = Math.max(most, needed - paychecks * paycheckCents);
    [from, later] = [at, after];
  }
  return most;
}

/** Assigns one session's money in order. Every item appears in the result, funded or not. */
export function allocate(input: AllocationInput): Allocation {
  const { session, schedule, funds } = input;
  assertCents(input.checkingCents, 'Checking balance');
  assertNotNegative(input.unclearedCents, 'Uncleared payments');
  const plan = effectivePlan(input.plan);
  const moneyInCents = input.checkingCents - input.unclearedCents;
  const sessionDate = sessionDay(session, schedule);

  const billNeeds = billsDueInSession(input.bills, session, schedule).map((b) => billNeed(b, funds, duesInSession(b, session, schedule).length));

  const paying = input.cards.filter((c) => c.notPaying?.mode !== 'none' && !isPausedOn(c.notPaying, sessionDate));
  const isDue = (c: Card) => isCardInSession(c, session, schedule);
  const cardsDue = paying.filter(isDue);
  const cards = paying.map((c) => (isDue(c) ? c : withoutMinimum(c)));

  const contributions = contributionsFor(input.bills, funds, session, schedule);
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

  const held = holdForLater(input, plan);
  const needs: Need[] = [
    ...billNeeds.filter((n) => n.step === 'survival'),
    ...billNeeds.filter((n) => n.step === 'required'),
    ...cardsDue.map((c) => need('required', 'cardMinimum', c.id, c.name, cardMinimum(c))),
    // Soonest due first, so if money runs out the bill furthest away waits.
    ...contributions.map((c) => need('saveAhead', 'fund', c.billId, c.label, chosenFor(c.billId, c.amountCents))),
    ...billNeeds.filter((n) => n.step === 'flexible'),
    need('living', 'living', null, 'Living money', plan.livingCents),
    ...(held > 0 ? [need('nextPayday', 'hold', null, 'Kept for later paydays', held)] : []),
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

/** The whole minimum of one month, allowing for a choice to pay only part. */
export function wholeMinimum(c: Card): Cents {
  assertNotNegative(c.minimumCents, 'Card minimum');
  return c.notPaying?.mode === 'part' ? c.notPaying.partCents ?? 0 : c.minimumCents;
}
/** The smallest payment a card needs now: its minimum, less what was already paid toward it. */
export const cardMinimum = (c: Card): Cents => Math.min(Math.max(0, wholeMinimum(c) - (c.partPaidCents ?? 0)), Math.max(0, c.balanceCents));
/** The card as it is in later months, when a part payment made now no longer counts. */
export const nextMonths = <T extends Card>(c: T): T => (c.partPaidCents ? { ...c, partPaidCents: 0 } : c);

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
