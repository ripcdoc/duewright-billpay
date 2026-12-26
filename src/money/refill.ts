import type { Cents } from './cents.ts';
import { isMonthly, shareOfMonth } from './paydays.ts';
import type { PaySchedule } from './paydays.ts';
import type { PlanSettings } from './plan.ts';

/**
 * Walks a fund's history, oldest first: money taken out counts as used until the same amount has gone back in.
 * `since` names the movement that began it, so a choice made about one emergency is not carried over to the next.
 */
export function fundUsed(movements: Array<{ id: string; cents: Cents }>): { usedCents: Cents; since: string | null } {
  let [usedCents, since] = [0, null as string | null];
  for (const m of movements) {
    const next = Math.max(0, usedCents - m.cents);
    since = next === 0 ? null : since ?? m.id;
    usedCents = next;
  }
  return { usedCents, since };
}

const MONTHS = 6;
const ROUND_TO = 500;
/** About half a year to be full again, in whole $5 steps. Only a suggestion: someone chooses the amount. */
export const suggestedRefill = (dueCents: Cents): Cents => Math.min(dueCents, Math.ceil(dueCents / MONTHS / ROUND_TO) * ROUND_TO);

/** What one session puts back. A plan's own emergency amount counts toward it, and the last one is only what is missing. */
export function withRefill(session: PlanSettings, dueCents: Cents, monthlyCents: Cents, schedule: PaySchedule): PlanSettings {
  const share = isMonthly(schedule) ? monthlyCents : shareOfMonth(monthlyCents, schedule);
  return { ...session, emergencyCents: Math.max(session.emergencyCents, Math.min(dueCents, share)) };
}
