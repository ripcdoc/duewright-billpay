import { describe, expect, it } from 'vitest';
import { fundUsed, suggestedRefill, withRefill } from '../src/money/index.ts';
import { BILL_DAY, plan } from './helpers.ts';

/** All figures are invented. */
const moves = (...cents: number[]) => fundUsed(cents.map((c, i) => ({ id: `m${i}`, cents: c })));

describe('putting emergency money back', () => {
  it('counts what was used until it is back, and knows which use began it', () => {
    expect(moves(50_000)).toEqual({ usedCents: 0, since: null });
    expect(moves(50_000, -20_000, 5_000, -1_000)).toEqual({ usedCents: 16_000, since: 'm1' });
    expect(moves(50_000, -20_000, 25_000)).toEqual({ usedCents: 0, since: null });
    // Extra saved before does not count toward a later use.
    expect(moves(50_000, -20_000, 25_000, -3_000)).toEqual({ usedCents: 3_000, since: 'm3' });
  });
  it('suggests about six months in $5 steps, never more than is missing', () => {
    expect([40_000, 30_000, 1_000, 300].map(suggestedRefill)).toEqual([7_000, 5_000, 500, 300]);
  });
  it('raises only the emergency amount, and the last one is only what is missing', () => {
    const p = plan({ emergencyCents: 0 });
    expect(withRefill(p, 40_000, 7_000, BILL_DAY)).toEqual({ ...p, emergencyCents: 7_000 });
    expect(withRefill(p, 2_500, 7_000, BILL_DAY).emergencyCents).toBe(2_500);
    expect(withRefill(p, 0, 7_000, BILL_DAY).emergencyCents).toBe(0);
  });
  it('counts what the plan already adds, and shares a month between its paydays', () => {
    expect(withRefill(plan({ emergencyCents: 9_000 }), 40_000, 7_000, BILL_DAY).emergencyCents).toBe(9_000);
    expect(withRefill(plan({ emergencyCents: 2_000 }), 40_000, 7_000, { days: [1, 15] }).emergencyCents).toBe(3_500);
  });
});
