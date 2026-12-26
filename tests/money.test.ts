import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  activeDue, addDays, allocate, assertDate, billsDueInSession, contributionFor, extraForCards, formatMoney, isUnusual, nextSession, parseMoney, payingMonth, projectTo, recordBillPayment,
  recordContribution, recordOneOff, remindersFor, retireBill, setNotPaying, sourcesFor, sum, todayIn,
} from '../src/money/index.ts';
import type { Bill } from '../src/money/index.ts';
import { BILL_DAY, bill, card, emergency, fund, home, input, plan } from './helpers.ts';

const cardExtras = (over: Parameters<typeof input>[0]) =>
  allocate(input(over)).lines.filter((l) => l.kind === 'cardExtra').map((l) => [l.refId, l.assignedCents]);

describe('dates', () => {
  it('uses the household time zone, so an evening session keeps its own date', () => {
    expect(todayIn(new Date('2030-01-04T03:30:00Z'))).toBe('2030-01-03');
    expect(todayIn(new Date('2030-07-04T03:59:00Z'))).toBe('2030-07-03');
  });
  it('rejects dates that do not exist', () => {
    expect(() => assertDate('2030-02-30')).toThrow();
    expect(() => assertDate('2030-13-01')).toThrow();
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
  it('pays a bill at the last session on or before its due date', () => {
    expect(payingMonth('2030-03-03', 3)).toBe('2030-03');
    expect(payingMonth('2030-03-02', 3)).toBe('2030-02');
    expect(payingMonth('2030-01-01', 3)).toBe('2029-12');
    expect(payingMonth('2030-02-28', 31)).toBe('2030-02');
  });
  it('includes overdue bills in the session', () => {
    expect(billsDueInSession([bill({ nextDue: '2029-11-15' })], '2030-01', BILL_DAY)).toHaveLength(1);
  });
});

describe('assigning money', () => {
  it('follows the agreed order', () => {
    const steps = allocate(input({
      bills: [
        bill({ id: 'fun', priority: 'flexible' }), bill({ id: 'phone' }), bill({ id: 'heat', priority: 'survival' }),
        bill({ id: 'tax', everyMonths: 12, nextDue: '2030-07-15', saveAhead: true }),
      ],
      funds: [fund({ billId: 'tax' }), emergency()], cards: [card()],
    })).lines.map((l) => l.step);
    expect([...new Set(steps)]).toEqual(
      ['survival', 'required', 'saveAhead', 'flexible', 'living', 'holiday', 'unexpected', 'extraCard'],
    );
  });
  it('accounts for every cent, whatever the income', () => {
    const month = {
      bills: [
        bill({ id: 'heat', priority: 'survival', expectedCents: 7_333 }), bill({ id: 'fun', priority: 'flexible' }),
        bill({ id: 'tax', everyMonths: 12, nextDue: '2030-08-01', expectedCents: 50_001, saveAhead: true }),
      ],
      funds: [fund({ billId: 'tax', balanceCents: 777 }), emergency()],
      cards: [card(), card({ id: 'c2', aprBasisPoints: 2_999, balanceCents: 8_123 })],
    };
    for (let checkingCents = -5_000; checkingCents < 150_000; checkingCents += 997) {
      const r = allocate(input({ ...month, checkingCents }));
      expect(sum(r.lines.map((l) => l.assignedCents)) + r.leftCents).toBe(checkingCents);
      expect(r.lines.every((l) => l.assignedCents + l.unfundedCents === l.neededCents)).toBe(true);
      const must = r.lines.filter((l) => ['survival', 'required', 'saveAhead'].includes(l.step));
      const missing = sum(must.map((l) => l.unfundedCents));
      expect(r.shortfallCents).toBe(missing + (missing > 0 ? Math.max(0, -checkingCents) : 0));
      if (checkingCents >= 0) expect(r.leftCents).toBeGreaterThanOrEqual(0);
    }
  });
  it('protects payments that have not cleared', () => {
    expect(allocate(input({ checkingCents: 10_000, unclearedCents: 4_000 })).moneyInCents).toBe(6_000);
  });
  it('sends extra card money to the highest APR first, up to the full balance', () => {
    const cards = [card({ id: 'low', aprBasisPoints: 1_500 }), card({ id: 'high', aprBasisPoints: 2_900, balanceCents: 10_000 }),
      card({ id: 'unknown', aprBasisPoints: null })];
    const fixed = (cents: number) => plan({ extraCard: { mode: 'fixed', cents } });
    expect(cardExtras({ cards, plan: fixed(5_000) })).toEqual([['high', 5_000]]);
    expect(cardExtras({ cards, plan: fixed(20_000) })).toEqual([['high', 7_500], ['low', 12_500]]);
    expect(cardExtras({ cards, checkingCents: 9_999_999 })).toEqual([['high', 7_500], ['low', 27_500], ['unknown', 27_500]]);
  });
  it('never asks for more than a card balance', () => {
    const r = allocate(input({ cards: [card({ balanceCents: 1_200, minimumCents: 2_500 })] }));
    expect(r.byStep.required).toBe(1_200);
    expect(r.byStep.extraCard).toBe(0);
  });
  it('leaves out a card marked Not paying and pays only the chosen part', () => {
    const by = { decidedBy: 'Alex', decidedOn: '2030-01-01' };
    expect(allocate(input({ cards: [card({ notPaying: { mode: 'none', ...by } })] })).lines.some((l) => l.refId === 'c')).toBe(false);
    const part = allocate(input({ cards: [card({ notPaying: { mode: 'part', partCents: 1_000, ...by } })] }));
    expect(part.byStep).toMatchObject({ required: 1_000, extraCard: 0 });
  });
  it('refills the emergency fund only up to its target', () => {
    const r = allocate(input({ funds: [emergency({ balanceCents: 99_000 })], plan: plan({ unexpectedCents: 0 }) }));
    expect(r.byStep.unexpected).toBe(1_000);
  });
  it('pays a due bill from its savings and asks checking only for the rest', () => {
    const b = bill({ everyMonths: 12, expectedCents: 40_000, saveAhead: true });
    const line = allocate(input({ bills: [b], funds: [fund({ balanceCents: 35_000 })] })).lines[0];
    expect(line).toMatchObject({ fromSavingsCents: 35_000, neededCents: 5_000 });
  });
  it('saves less only by the confirmed amount, and shows the effect', () => {
    const b = bill({ everyMonths: 12, nextDue: '2030-05-15', expectedCents: 40_000, saveAhead: true });
    const r = allocate(input({ bills: [b], funds: [fund()], confirmedSaveAhead: { b: 4_000 } }));
    expect(r.shortfallCents).toBe(0);
    expect(r.transfers).toEqual({ savings: 4_000 });
    expect(r.savingLess).toMatchObject([{
      confirmed: true, neededCents: 10_000, laterMonthlyBeforeCents: 10_000, laterMonthlyAfterCents: 12_000, unsavedAtDueCents: 0,
    }]);
  });
  it('shows early when a bill is too close to save for at an even pace', () => {
    const b = bill({ everyMonths: 12, nextDue: '2030-03-15', expectedCents: 60_000, saveAhead: true });
    expect(contributionFor(b, fund(), '2030-01', BILL_DAY)).toMatchObject({ amountCents: 30_000, aboveEvenPaceCents: 25_000 });
  });
  it('gives one transfer total per account, including the emergency fund', () => {
    const b = bill({ everyMonths: 12, nextDue: '2030-05-15', expectedCents: 40_000, saveAhead: true });
    const funds = [fund(), emergency(), fund({ id: 'h', kind: 'holiday', billId: null, accountId: 'vault' })];
    const r = allocate(input({ bills: [b], funds, plan: plan({ holidayCents: 2_000 }) }));
    expect(r.transfers).toEqual({ savings: 14_000, vault: 2_000 });
  });
  it('refuses fractions of a cent', () => {
    expect(() => allocate(input({ checkingCents: 10.5 }))).toThrow(RangeError);
  });
});

describe('recording', () => {
  const pay = { paymentId: 'p', billId: 'b', sessionId: 's', paidOn: '2030-01-03', paidBy: 'Alex' };
  it('asks before changing the expected amount', () => {
    const start = home({ bills: [bill()] });
    const r = recordBillPayment(start, { ...pay, amountCents: 5_600 });
    expect(r.askToUpdateExpected).toBe(true);
    expect(r.household.bills[0]!.expectedCents).toBe(5_000);
    expect(recordBillPayment(start, { ...pay, amountCents: 5_000 }).askToUpdateExpected).toBe(false);
  });
  it('finishes a one-time bill once it is paid, and will not pay it twice', () => {
    const { household } = recordBillPayment(home({ bills: [bill({ everyMonths: null })] }), { ...pay, amountCents: 5_000 });
    expect(household.bills[0]!.nextDue).toBeNull();
    expect(() => recordBillPayment(household, { ...pay, amountCents: 5_000 })).toThrow(/Nothing is due/);
  });
  it('counts a savings transfer once per session', () => {
    const once = recordContribution(home({ funds: [fund()] }), 'f', 's', 1_000);
    expect(once.funds[0]!.balanceCents).toBe(1_000);
    expect(() => recordContribution(once, 'f', 's', 1_000)).toThrow(/already recorded/);
  });
  it('asks where savings go when a bill is retired', () => {
    const start = home({ bills: [bill()], funds: [fund({ balanceCents: 7_000 }), emergency(), emergency({ id: 'v', accountId: 'vault' })] });
    expect(() => retireBill(start, 'b', '2030-01-20')).toThrow(/Choose where/);
    const moved = retireBill(start, 'b', '2030-01-20', 'emergency');
    expect(moved.household.funds.map((f) => f.balanceCents)).toEqual([0, 57_000, 50_000]);
    expect(moved.transferNeeded).toBe(false);
    expect(retireBill(start, 'b', '2030-01-20', 'v').transferNeeded).toBe(true);
  });
  it('shows what each source really has for an unexpected expense', () => {
    const sources = sourcesFor({
      amountCents: 15_000, checkingCents: 60_000, unclearedCents: 5_000, unpaidCents: 25_000, livingCents: 20_000,
      funds: [emergency(), fund({ id: 'u', kind: 'unexpected', billId: null, balanceCents: 6_000 })],
    });
    expect(sources.map((s) => [s.kind, s.availableCents, s.coversIt])).toEqual([
      ['unexpected', 6_000, false], ['checking', 10_000, false], ['living', 20_000, true], ['emergency', 50_000, true],
    ]);
  });
  it('will not take more from the emergency fund than it holds', () => {
    expect(() => recordOneOff(home({ funds: [emergency()] }), {
      paymentId: 'p', label: 'Repair', amountCents: 50_001, source: 'emergency', paidOn: '2030-01-12', paidBy: 'Alex',
    })).toThrow(/enough/);
  });
});

describe('Not paying', () => {
  const choose = (b: Bill, over: Partial<NonNullable<Bill['notPaying']>>) =>
    setNotPaying(b, { mode: 'none', decidedBy: 'Alex', decidedOn: '2030-01-01', ...over });
  it('pays only the chosen part', () => {
    const r = allocate(input({ bills: [choose(bill(), { mode: 'part', partCents: 2_000 })] }));
    expect(r.lines[0]).toMatchObject({ refId: 'b', neededCents: 2_000 });
  });
  it('brings a paused bill back on its date without calling the gap overdue', () => {
    const paused = choose(bill(), { mode: 'paused', until: '2030-04-01' });
    expect(billsDueInSession([paused], '2030-02', BILL_DAY)).toEqual([]);
    expect(remindersFor([paused], [], '2030-03-20')).toEqual([]);
    expect(activeDue(paused)).toBe('2030-04-15');
    expect(remindersFor([paused], [], '2030-04-02')).toMatchObject([{ kind: 'due' }]);
  });
  it('keeps a paused one-time bill quiet until the pause ends', () => {
    const paused = choose(bill({ everyMonths: null }), { mode: 'paused', until: '2030-04-10' });
    expect(billsDueInSession([paused], '2030-03', BILL_DAY)).toEqual([]);
    expect(billsDueInSession([paused], '2030-04', BILL_DAY)).toHaveLength(1);
  });
  it('stops saving for a bill that is not being paid', () => {
    const b = choose(bill({ everyMonths: 12, nextDue: '2030-09-15', saveAhead: true }), {});
    expect(contributionFor(b, fund(), '2030-01', BILL_DAY)).toBeNull();
  });
  it('still shows something new on a quiet debt', () => {
    const debt = choose(bill({ everyMonths: null, nextDue: null }), {});
    const item = { id: 'i', billId: 'b', title: 'Settlement offer', deadline: '2030-02-01', done: false };
    expect(remindersFor([debt], [item], '2030-01-20')).toMatchObject([{ kind: 'debtItem', label: 'Settlement offer', daysLeft: 12 }]);
    expect(remindersFor([debt], [{ ...item, done: true }], '2030-01-20')).toEqual([]);
  });
});

describe('reminders', () => {
  it('steps through the lead times and then turns overdue', () => {
    const at = (today: string) => remindersFor([bill({ nextDue: '2030-06-15' })], [], today).map((r) => [r.kind, r.leadDays]);
    expect(at('2030-04-15')).toEqual([]);
    expect(at('2030-04-16')).toEqual([['due', 60]]);
    expect(at('2030-05-20')).toEqual([['due', 30]]);
    expect(at('2030-06-15')).toEqual([['due', 7]]);
    expect(at('2030-06-16')).toEqual([['overdue', null]]);
  });
});

describe('typed amounts', () => {
  it('reads clear amounts and refuses the rest', () => {
    const cases: Array<[string, number | null]> = [
      ['12', 1_200], ['12.5', 1_250], ['$1,234.56', 123_456], ['.75', 75], [' 0 ', 0], ['-3.10', -310], ['4.35', 435],
      ['', null], ['.', null], ['1.234', null], ['1,23', null], ['12a', null], ['1e3', null], ['$', null],
    ];
    for (const [typed, cents] of cases) expect(parseMoney(typed), typed).toBe(cents);
  });
  it('shows amounts with separators', () => {
    expect([0, 5, 123_456_789, -250].map(formatMoney)).toEqual(['$0.00', '$0.05', '$1,234,567.89', '-$2.50']);
  });
});

describe('looking ahead', () => {
  it('finds the next session', () => {
    expect(nextSession('2030-01-02', 3, [])).toBe('2030-01');
    expect(nextSession('2030-01-02', 3, ['2030-01'])).toBe('2030-02');
    expect(nextSession('2030-12-22', 3, [])).toBe('2031-01');
  });
  it('assumes earlier sessions pay their bills and save in full', () => {
    const tax = bill({ id: 'tax', everyMonths: 3, nextDue: '2030-03-15', expectedCents: 9_000, saveAhead: true });
    const at = (month: string) => projectTo([bill(), tax], [fund({ billId: 'tax' })], '2030-01', month, BILL_DAY);
    expect(at('2030-01').bills).toEqual([bill(), tax]);
    expect(at('2030-03').funds[0]!.balanceCents).toBe(9_000);
    expect(at('2030-04').bills.map((b) => b.nextDue)).toEqual(['2030-04-15', '2030-06-15']);
    expect(at('2030-04').funds[0]!.balanceCents).toBe(0);
    expect(billsDueInSession(at('2030-04').bills, '2030-04', BILL_DAY).map((b) => b.id)).toEqual(['b']);
  });
});

describe('a bill missed last month', () => {
  const missed = bill({ nextDue: '2029-12-15' });
  it('needs money for both due dates, and reports the shortfall for both', () => {
    const r = allocate(input({ bills: [missed], checkingCents: 7_000 }));
    expect(r.lines.find((l) => l.refId === 'b')).toMatchObject({ neededCents: 10_000, assignedCents: 7_000 });
    expect(r.shortfallCents).toBe(3_000);
  });
});

it('keeps the money folder free of screen, database and clock code', () => {
  const folder = new URL('../src/money/', import.meta.url);
  for (const file of readdirSync(folder)) {
    const code = readFileSync(new URL(file, folder), 'utf8');
    const imports = [...code.matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
    expect(imports.filter((i) => !i.startsWith('./')), file).toEqual([]);
    expect(code, file).not.toMatch(/Date\.now|new Date\(\)|process\.|fetch\(/);
  }
});

describe('an amount far from the usual one', () => {
  it('is more than 15% and more than $10 away, either way', () => {
    expect(isUnusual(20_000, 23_000)).toBe(false);
    expect(isUnusual(20_000, 23_001)).toBe(true);
    expect(isUnusual(20_000, 16_999)).toBe(true);
    // On a small bill, 15% would be only pennies.
    expect(isUnusual(2_000, 3_000)).toBe(false);
    expect(isUnusual(2_000, 3_001)).toBe(true);
  });
  it('is never nothing due, nor a bill without a usual amount', () => {
    expect(isUnusual(20_000, 0)).toBe(false);
    expect(isUnusual(0, 50_000)).toBe(false);
  });
});

describe('card statements', () => {
  const high = card({ id: 'high', aprBasisPoints: 2_900, balanceCents: 90_000, minimumCents: 3_000 });
  const low = card({ id: 'low', aprBasisPoints: 1_500, balanceCents: 40_000, minimumCents: 2_500, statementCents: 12_500 });
  const quiet = plan({ livingCents: 0, unexpectedCents: 0, emergencyCents: 0 });
  it('pays a statement in full from leftover money before the highest APR gets the rest', () => {
    expect(cardExtras({ checkingCents: 35_500, cards: [high, low], plan: quiet })).toEqual([['high', 20_000], ['low', 10_000]]);
  });
  it('pays only the minimum when the whole statement does not fit', () => {
    expect(cardExtras({ checkingCents: 15_000, cards: [high, low], plan: quiet })).toEqual([['high', 9_500], ['low', 0]].filter(([, n]) => n));
  });
  it('never takes money from living money, and stays within a fixed extra amount', () => {
    const r = allocate(input({ checkingCents: 25_000, cards: [low], plan: plan({ livingCents: 20_000, unexpectedCents: 0, emergencyCents: 0 }) }));
    expect(r.byStep).toMatchObject({ required: 2_500, living: 20_000, extraCard: 2_500 });
    const fixed = plan({ ...quiet, extraCard: { mode: 'fixed', cents: 5_000 } });
    expect(cardExtras({ checkingCents: 90_000, cards: [high, low], plan: fixed })).toEqual([['high', 5_000]]);
  });
  it('gives real money to the statement first when a fixed amount is not fully there', () => {
    const fixed = plan({ ...quiet, extraCard: { mode: 'fixed', cents: 20_000 } });
    const r = allocate(input({ checkingCents: 17_500, cards: [high, low], plan: fixed }));
    expect(r.lines.filter((l) => l.kind === 'cardExtra').map((l) => [l.refId, l.assignedCents, l.unfundedCents])).toEqual([['high', 2_000, 8_000], ['low', 10_000, 0]]);
    expect(r.leftCents).toBe(0);
  });
  it('ignores a statement larger than the balance, as after a payment', () => {
    expect(extraForCards([card({ balanceCents: 5_000, minimumCents: 2_500, statementCents: 30_000 })], 50_000)).toEqual({ c: 2_500 });
  });
});
