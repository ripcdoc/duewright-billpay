import { describe, expect, it } from 'vitest';
import {
  addMonths, allocate, assignDifference, billsDueInSession, contributionFor, differenceByStep, dueAfter,
  effectivePlan, recordBillPayment, recordOneOff, reconcile, remindersFor, resumePaying,
  retireBill, setNotPaying,
} from '../src/money/index.ts';
import type { PlanSettings } from '../src/money/index.ts';
import { BILL_DAY, bill, card, emergency, fund, home, input, plan } from './helpers.ts';

/** The rules that must always hold. Tests 11, 13 and 14 are in other files. */
describe('must-pass tests', () => {
  it('1: a $600 semi-annual bill with $100 saved and 5 sessions left needs $100', () => {
    const b = bill({ everyMonths: 6, nextDue: '2030-06-15', expectedCents: 60_000, saveAhead: true });
    const c = contributionFor(b, fund({ balanceCents: 10_000 }), '2030-01', BILL_DAY);
    expect(c).toMatchObject({ sessionsLeft: 5, amountCents: 10_000 });
  });

  it('2: missing a month raises later contributions and the bill is still fully funded', () => {
    const b = bill({ everyMonths: 6, nextDue: '2030-06-15', expectedCents: 60_000, saveAhead: true });
    let f = fund({ balanceCents: 10_000 });
    const amounts: number[] = [];
    for (let month = '2030-01'; month < '2030-06'; month = addMonths(month, 1)) {
      const amount = contributionFor(b, f, month, BILL_DAY)!.amountCents;
      amounts.push(amount);
      if (month !== '2030-02') f = { ...f, balanceCents: f.balanceCents + amount, contributedThrough: month };
    }
    expect(amounts).toEqual([10_000, 10_000, 13_334, 13_333, 13_333]);
    expect(f.balanceCents).toBe(60_000);
  });

  it('3: paying a yearly bill moves the due date one year and restarts its savings', () => {
    const b = bill({ everyMonths: 12, nextDue: '2030-01-15', expectedCents: 36_000, saveAhead: true });
    const { household } = recordBillPayment(home({ bills: [b], funds: [fund({ balanceCents: 36_000 })] }), {
      paymentId: 'p', billId: 'b', sessionId: 's', amountCents: 36_000, paidOn: '2030-01-03', paidBy: 'Alex',
    });
    expect(household.bills[0]!.nextDue).toBe('2031-01-15');
    expect(household.funds[0]!.balanceCents).toBe(0);
    expect(household.payments[0]).toMatchObject({ amountCents: 36_000, fromFundCents: 36_000 });
    expect(contributionFor(household.bills[0]!, household.funds[0]!, '2030-01', BILL_DAY)).toBeNull();
    expect(contributionFor(household.bills[0]!, household.funds[0]!, '2030-02', BILL_DAY)).toMatchObject({
      sessionsLeft: 11, amountCents: 3_273,
    });
  });

  it('4: a bill due the 31st works in short months, including February', () => {
    const b = bill({ dueDay: 31 });
    const dates = ['2028-01-31'];
    for (let i = 0; i < 5; i++) dates.push(dueAfter(b, dates.at(-1)!)!);
    expect(dates).toEqual(['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30', '2028-05-31', '2028-06-30']);
    expect(dueAfter(b, '2030-01-31')).toBe('2030-02-28');
    expect(dueAfter({ everyMonths: 12, dueDay: 29 }, '2028-02-29')).toBe('2029-02-28');
  });

  it('5: December and Normal, given the same income, change only items 4 to 7', () => {
    const shared = {
      bills: [
        bill({ id: 'heat', priority: 'survival' }),
        bill({ id: 'phone' }),
        bill({ id: 'tax', everyMonths: 12, nextDue: '2030-07-15', expectedCents: 60_000, saveAhead: true }),
        bill({ id: 'stream', priority: 'flexible', expectedCents: 1_500 }),
      ],
      cards: [card()],
      funds: [fund({ billId: 'tax' }), emergency()],
    };
    const normal = allocate(input({ ...shared, plan: plan() }));
    const december = allocate(input({
      ...shared, plan: plan({ livingCents: 25_000, holidayCents: 30_000, extraCard: { mode: 'fixed', cents: 0 } }),
    }));
    const diff = differenceByStep(december, normal);
    expect(diff).toMatchObject({ survival: 0, required: 0, saveAhead: 0, flexible: 0 });
    expect(diff).toMatchObject({ living: 5_000, holiday: 30_000, extraCard: -27_500 });
    const protectedLines = (a: typeof normal) =>
      a.lines.filter((l) => ['survival', 'required', 'saveAhead', 'flexible'].includes(l.step));
    expect(protectedLines(december)).toEqual(protectedLines(normal));
  });

  it('6: a plan cannot reduce a survival bill or card minimum', () => {
    const shared = { bills: [bill({ priority: 'survival' })], cards: [card()] };
    const greedy = {
      livingCents: 9_999_999, holidayCents: 9_999_999, unexpectedCents: 9_999_999, emergencyCents: 9_999_999,
      extraCard: { mode: 'fixed', cents: 9_999_999 }, survival: 0, required: 0, minimumCents: 0,
    } as PlanSettings;
    const result = allocate(input({ ...shared, checkingCents: 7_500, plan: greedy }));
    expect(result.byStep).toMatchObject({ survival: 5_000, required: 2_500, living: 0 });
    expect(effectivePlan(plan(), { survival: 0 } as Partial<PlanSettings>)).not.toHaveProperty('survival');
    for (const key of ['livingCents', 'holidayCents', 'unexpectedCents', 'emergencyCents'] as const) {
      expect(() => effectivePlan(plan(), { [key]: -1 })).toThrow(RangeError);
    }
    expect(() => effectivePlan(plan({ extraCard: { mode: 'fixed', cents: -1 } }))).toThrow(RangeError);
  });

  it('7: a one-off paid on the 12th leaves the completed session and its paid bills unchanged', () => {
    const paid = recordBillPayment(home({ bills: [bill()], funds: [emergency()] }), {
      paymentId: 'p1', billId: 'b', sessionId: 's', amountCents: 5_000, paidOn: '2030-01-03', paidBy: 'Alex',
    }).household;
    const before = { ...paid, sessions: [{ ...paid.sessions[0]!, status: 'completed' as const }] };
    const snapshot = structuredClone(before);
    const after = recordOneOff(before, {
      paymentId: 'p2', label: 'Tow truck', amountCents: 12_000, source: 'emergency', paidOn: '2030-01-12', paidBy: 'Sam',
    });
    expect(before).toEqual(snapshot);
    expect(after.sessions).toEqual(snapshot.sessions);
    expect(after.bills).toEqual(snapshot.bills);
    expect(after.payments.filter((p) => p.sessionId === 's')).toEqual(snapshot.payments);
    expect(after.payments[1]).toMatchObject({ sessionId: null, paidOn: '2030-01-12', paidBy: 'Sam' });
    expect(after.funds[0]!.balanceCents).toBe(38_000);
  });

  it('8: retiring a bill keeps its history and removes it from next month', () => {
    const start = home({ bills: [bill({ id: 'b' }), bill({ id: 'other' })] });
    const paid = recordBillPayment(start, {
      paymentId: 'p', billId: 'b', sessionId: 's', amountCents: 5_000, paidOn: '2030-01-03', paidBy: 'Alex',
    }).household;
    expect(billsDueInSession(paid.bills, '2030-02', BILL_DAY).map((b) => b.id)).toContain('b');
    const { household } = retireBill(paid, 'b', '2030-01-20');
    expect(billsDueInSession(household.bills, '2030-02', BILL_DAY).map((b) => b.id)).toEqual(['other']);
    expect(household.bills.find((b) => b.id === 'b')).toBeDefined();
    expect(household.payments).toEqual(paid.payments);
  });

  it('9: portions always add up to the entered balance, or the difference is shown', () => {
    const funds = [fund({ balanceCents: 12_345 }), emergency(), fund({ id: 'x', accountId: 'vault', balanceCents: 999 })];
    expect(reconcile(funds, 'savings', 62_345)).toMatchObject({ differenceCents: 0, matches: true });
    expect(reconcile(funds, 'savings', 62_500)).toMatchObject({ differenceCents: 155, matches: false });
    expect(reconcile(funds, 'savings', 60_000)).toMatchObject({ differenceCents: -2_345, matches: false });

    const fixed = assignDifference(funds, 'savings', 60_000, { f: -2_000, emergency: -345 });
    expect(reconcile(fixed, 'savings', 60_000).matches).toBe(true);
    expect(() => assignDifference(funds, 'savings', 60_000, { f: -2_000 })).toThrow(/difference/);
    expect(() => assignDifference(funds, 'savings', 60_000, { x: -2_345 })).toThrow(/No such portion/);
    expect(() => assignDifference(funds, 'savings', 0, { f: -62_345 })).toThrow(/negative/);
  });

  it('10: a shortfall is reported exactly and nothing is dropped silently', () => {
    const month = {
      bills: [
        bill({ id: 'heat', priority: 'survival', expectedCents: 8_000 }),
        bill({ id: 'phone', expectedCents: 4_000 }),
        bill({ id: 'near', everyMonths: 12, nextDue: '2030-03-15', expectedCents: 6_000, saveAhead: true }),
        bill({ id: 'far', everyMonths: 12, nextDue: '2030-11-15', expectedCents: 30_000, saveAhead: true }),
        bill({ id: 'stream', priority: 'flexible', expectedCents: 1_000 }),
      ],
      cards: [card()],
      funds: [fund({ id: 'f1', billId: 'near' }), fund({ id: 'f2', billId: 'far' })],
    };
    // Must cover: 8,000 + 4,000 + 2,500 + 3,000 + 3,000 = 20,500
    const short = allocate(input({ ...month, checkingCents: 18_000 }));
    expect(short.shortfallCents).toBe(2_500);
    expect(short.lines.filter((l) => l.refId).map((l) => l.refId)).toEqual(
      expect.arrayContaining(['heat', 'phone', 'c', 'near', 'far', 'stream']),
    );
    expect(short.unfunded.map((l) => [l.label === 'Sample bill' ? l.refId : l.label, l.unfundedCents])).toEqual([
      ['far', 2_500], ['stream', 1_000], ['Living money', 20_000], ['Unexpected expenses', 3_000], ['Emergency fund', 4_000],
    ]);
    expect(short.savingLess).toEqual([expect.objectContaining({
      billId: 'far', neededCents: 3_000, assignedCents: 500, confirmed: false,
      laterMonthlyBeforeCents: 3_000, laterMonthlyAfterCents: 3_278,
    })]);

    expect(allocate(input({ ...month, checkingCents: 20_500 })).shortfallCents).toBe(0);
    expect(allocate(input({ ...month, checkingCents: 20_499 })).shortfallCents).toBe(1);
    expect(allocate(input({ ...month, checkingCents: -1_000 })).shortfallCents).toBe(21_500);
  });

  it('12: a bill marked Not paying stays quiet in every later month and returns when switched back', () => {
    const paid = recordBillPayment(home({ bills: [bill()] }), {
      paymentId: 'p', billId: 'b', sessionId: 's', amountCents: 5_000, paidOn: '2030-01-03', paidBy: 'Alex',
    }).household;
    const off = setNotPaying(paid.bills[0]!, { mode: 'none', decidedBy: 'Alex', decidedOn: '2030-01-20' });
    for (let i = 1; i <= 36; i++) {
      const session = addMonths('2030-01', i);
      const result = allocate(input({ session, checkingCents: 0, bills: [off], plan: plan({
        livingCents: 0, unexpectedCents: 0, emergencyCents: 0,
      }) }));
      expect(result.shortfallCents).toBe(0);
      expect(result.lines.some((l) => l.refId === 'b')).toBe(false);
      expect(remindersFor([off], [], `${session}-28`)).toEqual([]);
    }
    expect(paid.payments).toHaveLength(1);

    const on = resumePaying(off, '2031-06-20');
    expect(on.nextDue).toBe('2031-07-15');
    expect(billsDueInSession([on], '2031-07', BILL_DAY)).toHaveLength(1);
    expect(remindersFor([on], [], '2031-07-10')).toMatchObject([{ kind: 'due', leadDays: 7, daysLeft: 5 }]);
  });
});
