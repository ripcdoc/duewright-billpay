import type { AllocationInput, Bill, Card, Fund, Household, PlanSettings } from '../src/money/index.ts';

/** All figures in these tests are invented. */
export const BILL_DAY = 3;

export const bill = (over: Partial<Bill> = {}): Bill => ({
  id: 'b', name: 'Sample bill', priority: 'required', everyMonths: 1, everyWeeks: null, nextDue: '2030-01-15', dueDay: 15,
  expectedCents: 5_000, partPaidCents: 0, paidFrom: 'checking', saveAhead: false, startDate: '2029-01-01', endDate: null,
  leadDays: [60, 30, 7], notPaying: null, ...over,
});

export const card = (over: Partial<Card> = {}): Card => ({
  id: 'c', name: 'Sample card', balanceCents: 30_000, minimumCents: 2_500, aprBasisPoints: 2_000, dueDay: null, nextDue: null, notPaying: null, ...over,
});

export const fund = (over: Partial<Fund> = {}): Fund => ({
  id: 'f', label: 'Sample portion', kind: 'bill', billId: 'b', accountId: 'savings', balanceCents: 0,
  targetCents: null, contributedThrough: null, ...over,
});

export const emergency = (over: Partial<Fund> = {}) =>
  fund({ id: 'emergency', label: 'Emergency', kind: 'emergency', billId: null, balanceCents: 50_000, targetCents: 100_000, ...over });

export const plan = (over: Partial<PlanSettings> = {}): PlanSettings => ({
  livingCents: 20_000, holidayCents: 0, unexpectedCents: 3_000, emergencyCents: 4_000, extraCard: { mode: 'rest' }, ...over,
});

export const home = (over: Partial<Household> = {}): Household => ({
  bills: [], funds: [], payments: [],
  sessions: [{ id: 's', month: '2030-01', status: 'active', startedBy: 'Alex' }], ...over,
});

export const input = (over: Partial<AllocationInput> = {}): AllocationInput => ({
  session: '2030-01', schedule: BILL_DAY, checkingCents: 200_000, unclearedCents: 0,
  bills: [], cards: [], funds: [], plan: plan(), ...over,
});
