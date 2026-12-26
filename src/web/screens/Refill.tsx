import { useState } from 'react';
import { formatMoney, isMonthly, parseMoney, shareOfMonth, suggestedRefill, withRefill } from '../../money/index.ts';
import type { PlanSettings } from '../../money/index.ts';
import type { AppState } from '../../server/store.ts';
import { backTo } from '../nav.ts';
import { asText, count, Form, MoneyField, Notice, period, Row, Screen, useApp, useSave } from '../ui.tsx';

/** A session's plan amounts, with what someone chose to put back into the emergency fund. `sessionsBefore` is for looking ahead: those will have put back their part. */
export function refilled(state: AppState, session: PlanSettings, sessionsBefore = 0): PlanSettings {
  const { dueCents, monthlyCents } = state.refill;
  if (!monthlyCents) return session;
  const { schedule } = state.settings;
  const share = isMonthly(schedule) ? monthlyCents : shareOfMonth(monthlyCents, schedule);
  return withRefill(session, Math.max(0, dueCents - sessionsBefore * share), monthlyCents, schedule);
}

/** Offered until someone decides. After that it is on the Savings screen only. */
export function RefillRow({ always = false }: { always?: boolean }) {
  const { state } = useApp();
  const { dueCents, monthlyCents } = state.refill;
  if (dueCents === 0 || (monthlyCents !== null && !always)) return null;
  return (
    <div className="rows">
      <Row href="/refill" icon="savings" title={monthlyCents ? `Putting back ${formatMoney(monthlyCents)} a month` : 'Fill the emergency fund again?'} goes
        detail={`${formatMoney(dueCents)} of it was used and not put back yet`} />
    </div>
  );
}

/** Said beside a plan, so an amount nobody typed there is explained. */
export function RefillNote({ settings }: { settings: PlanSettings | null }) {
  const { state } = useApp();
  const { dueCents, monthlyCents } = state.refill;
  if (dueCents === 0 || !settings) return null;
  if (monthlyCents && settings.emergencyCents > 0) {
    return <Notice><strong>{formatMoney(settings.emergencyCents)} is planned for the emergency fund this {period(state)}.</strong> You chose to put back {formatMoney(monthlyCents)} a month, and {formatMoney(dueCents)} is still missing. <a href="#/refill">Change it</a></Notice>;
  }
  if (settings.emergencyCents > 0) return null;
  return <Notice><strong>{formatMoney(dueCents)} of emergency money was used and not put back.</strong> This plan adds nothing to the emergency fund. <a href="#/refill">Put some back each month</a></Notice>;
}

export function Refill() {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const { dueCents, monthlyCents } = state.refill;
  const [amount, setAmount] = useState(asText(monthlyCents || suggestedRefill(dueCents)));
  const back = backTo('/savings');
  if (dueCents === 0) return <Screen title="Emergency fund" back={back}><p className="good"><strong>✓ Nothing needs to be put back.</strong></p></Screen>;
  const cents = parseMoney(amount);
  const choose = (chosen: number) => void save('PUT', '/api/emergency-refill', { monthlyCents: chosen }, back);
  return (
    <Screen title="Fill the emergency fund again" back={back}>
      <p><strong>{formatMoney(dueCents)}</strong> was used and not put back yet. You can add a little to each month's plan until it is.</p>
      <Form busy={busy} error={error} action="Put this much back each month" onSubmit={() => {
        if (!cents || cents < 0) return setError('Enter an amount, like 50.00.');
        choose(cents);
      }}>
        <MoneyField label="How much a month?" value={amount} onValue={setAmount} />
        <p role="status">{cents !== null && cents > 0 && `Full again in about ${count(Math.ceil(dueCents / cents), 'month')}.`}</p>
      </Form>
      <p>It comes after bills, big-bill savings and living money, and before extra card payments. If money is short, less goes in. If your plan already adds to the emergency fund, that counts toward it. You see the amount in every session and can change it there. It stops by itself.</p>
      <button disabled={busy} onClick={() => choose(0)}>{monthlyCents ? 'Stop putting money back' : 'Not now'}</button>
    </Screen>
  );
}
