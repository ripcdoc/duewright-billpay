import { expect, describe, it } from 'vitest';
import { allocate, payoff, payoffCards, sessionPlanFrom } from '../src/money/index.ts';
import { BILL_DAY, card, input, plan } from './helpers.ts';
import { testServer } from './server.ts';

/** 24% is 2% a month and 12% is 1% a month, so these were worked out by hand, one month at a time. */
const big = card({ id: 'big', name: 'Big', balanceCents: 30_000, minimumCents: 2_500, aprBasisPoints: 2_400 });
const small = card({ id: 'small', name: 'Small', balanceCents: 10_000, minimumCents: 2_500, aprBasisPoints: 1_200 });

describe('card payoff estimate', () => {
  it('follows one card to the cent', () => {
    // $1,000 at 1% a month, paying $100: ten full payments and one of $58.98.
    expect(payoff([card({ balanceCents: 100_000, minimumCents: 10_000, aprBasisPoints: 1_200 })], 0, 'apr', '2030-01'))
      .toMatchObject({ months: 11, paidOffIn: '2030-11', interestCents: 5_898 });
  });
  it('compares the two orders, moving finished money to the next card', () => {
    const apr = payoff([small, big], 5_000, 'apr', '2030-01');
    expect(apr).toMatchObject({ months: 5, paidOffIn: '2030-05', interestCents: 1_850 });
    const smallest = payoff([small, big], 5_000, 'smallest', '2030-01');
    expect(smallest).toMatchObject({ months: 5, interestCents: 1_987 });
    expect(smallest.cards).toMatchObject([{ cardId: 'small', paidOffIn: '2030-02' }, { cardId: 'big', paidOffIn: '2030-05' }]);
  });
  it('handles a zero APR and crosses the year end', () => {
    expect(payoff([card({ balanceCents: 10_001, minimumCents: 5_000, aprBasisPoints: 0 })], 0, 'apr', '2030-12')).toMatchObject({ months: 3, paidOffIn: '2031-02', interestCents: 0 });
    expect(payoff([], 0, 'apr', '2030-01')).toMatchObject({ months: 0, paidOffIn: null, interestCents: 0 });
  });
  it('says so when a debt would never end', () => {
    const stuck = card({ balanceCents: 100_000, minimumCents: 2_000, aprBasisPoints: 2_400 });
    expect(payoffCards([stuck], '2030-01-01').growing).toEqual([stuck]);
    expect(payoff([stuck], 0, 'apr', '2030-01')).toMatchObject({ months: null, paidOffIn: null });
    expect(payoff([stuck], 5_000, 'apr', '2030-01').months).toBeGreaterThan(0);
  });
  it('never guesses an APR, and leaves out cards that are not being paid', () => {
    const choice = { decidedBy: 'Alex', decidedOn: '2030-01-01' };
    const unknown = card({ id: 'u', aprBasisPoints: null });
    const none = card({ id: 'n', notPaying: { mode: 'none', ...choice } });
    const paused = card({ id: 'p', notPaying: { mode: 'paused', until: '2030-06-01', ...choice } });
    const part = card({ id: 'part', notPaying: { mode: 'part', partCents: 1_000, ...choice } });
    const r = payoffCards([unknown, none, paused, part, card({ id: 'clear', balanceCents: 0 })], '2030-01-01');
    expect([r.counted, r.noApr, r.stopped].map((l) => l.map((c) => c.id))).toEqual([['part'], ['u'], ['n', 'p']]);
    // A card with a chosen part payment gets that and nothing extra while another card owes money.
    const two = payoff([part, big], 5_000, 'smallest', '2030-01');
    expect(two.cards.find((c) => c.cardId === 'big')!.paidOffIn! < two.cards.find((c) => c.cardId === 'part')!.paidOffIn!).toBe(true);
  });
});

describe('the order of extra card money', () => {
  const cards = [big, small];
  const extras = (cardOrder?: 'apr' | 'smallest') => {
    const settings = plan({ livingCents: 0, unexpectedCents: 0, emergencyCents: 0, extraCard: { mode: 'fixed', cents: 6_000 } });
    const result = allocate(input({ cards, plan: settings, ...(cardOrder && { cardOrder }) }));
    return { lines: result.lines.filter((l) => l.assignedCents > 0).map((l) => [l.step, l.refId, l.assignedCents]),
      items: sessionPlanFrom(result, [], cards, [], settings, '2030-01', BILL_DAY, cardOrder).items.map((i) => i.refId) };
  };
  const minimums = [['required', 'big', 2_500], ['required', 'small', 2_500]];
  it('stays highest APR first unless changed', () => {
    expect(extras()).toEqual({ lines: [...minimums, ['extraCard', 'big', 6_000]], items: ['big', 'small'] });
  });
  it('can go to the smallest balance first, after every minimum', () => {
    expect(extras('smallest')).toEqual({ lines: [...minimums, ['extraCard', 'small', 6_000]], items: ['small', 'big'] });
  });
  it('is saved for the household and used by the next session', async () => {
    const s = testServer();
    await s.setup();
    const add = (name: string, balanceCents: number, aprBasisPoints: number) => s.ok('POST', '/api/cards',
      { name, lastFour: null, website: null, phone: null, balanceCents, minimumCents: 2_500, aprBasisPoints, dueDay: null });
    expect((await s.send('POST', '/api/cards/start-progress')).statusCode).toBe(400);
    await add('Big', 30_000, 2_400);
    let state = await add('Small', 10_000, 1_200);
    expect(state.settings).toMatchObject({ cardOrder: 'apr', cardDebtStart: null });
    await s.ok('PUT', '/api/settings/card-order', { order: 'smallest' });
    state = await s.ok('POST', '/api/cards/start-progress');
    expect(state.settings).toMatchObject({ cardOrder: 'smallest', cardDebtStart: { date: state.today, cents: 40_000 } });
    await s.ok('POST', '/api/session', { month: state.nextSession, payerId: state.me.id });
    await s.ok('PUT', '/api/session/step', { step: 'plan', checkingCents: 11_000 });
    state = await s.ok('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: false });
    expect(state.session!.items!.map((i) => [i.label, i.suggestedCents])).toEqual([['Small', 8_500], ['Big', 2_500]]);
    await s.close();
  });
});
