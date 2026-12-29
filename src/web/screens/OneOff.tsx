import { useState } from 'react';
import {
  dayOf, effectivePlan, formatMoney, keptFor, parseMoney, planForSession, sessionBefore, sessionDay, sourcesFor, stillOwed, sum,
} from '../../money/index.ts';
import type { SourceKind } from '../../money/index.ts';
import type { AppState, BillInput } from '../../server/store.ts';
import { newPaymentId, setDraft } from '../nav.ts';
import { UNTRACKED } from './PaidFrom.tsx';
import { billsFromHint, Field, Form, goneFrom, MoneyField, Notice, Problem, Screen, Select, showDate, useApp, useSave } from '../ui.tsx';

const NAMES: Record<SourceKind, string> = { unexpected: 'Money set aside for unexpected expenses', checking: 'Checking', living: 'Living money', emergency: 'Emergency fund' };

/** Money in checking that already has a job, on a day like today. */
function protectedMoney(state: AppState) {
  const { session, settings, today } = state;
  if (session?.items) {
    const items = session.items.map((i) => keptFor(i, i));
    return { unpaidCents: sum(items) + sum(session.transfers.filter((t) => t.status === 'pending').map((t) => t.totalCents)) + session.heldCents + session.noPlaceCents, livingCents: session.livingCents };
  }
  // Until the next bill day arrives, its bills wait for that deposit. Only older ones need covering now.
  const month = today >= sessionDay(state.nextSession, settings.schedule) ? state.nextSession : sessionBefore(state.nextSession, settings.schedule);
  const chosen = state.monthPlans.find((m) => m.month === month);
  const plan = state.plans.find((p) => p.id === (chosen?.planId ?? 'normal')) ?? state.plans[0]!;
  return { unpaidCents: stillOwed(state.bills, state.funds, month, settings.schedule) + state.heldCents, livingCents: effectivePlan(planForSession(plan.settings, settings.schedule), chosen?.overrides).livingCents };
}

export function OneOff() {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [stage, setStage] = useState<'what' | 'wait' | 'later' | 'source' | 'again' | 'added'>('what');
  const [id] = useState(newPaymentId);
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [due, setDue] = useState(state.today);
  const [checking, setChecking] = useState('');
  const [source, setSource] = useState<SourceKind | null>(null);
  /** Another checking account, or one that is not in Duewright. */
  const [elsewhere, setElsewhere] = useState('');
  const [payerId, setPayerId] = useState(state.me.id);
  const [paidOn, setPaidOn] = useState(state.today);
  const cents = parseMoney(amount) ?? 0;
  const next = (to: typeof stage) => { setError(null); setStage(to); };

  if (stage === 'what') {
    return (
      <Screen title="Something came up" back="/">
        <Form busy={false} error={error} action="Next" onSubmit={() => {
          if (!label.trim()) return setError('Enter what it is.');
          if (parseMoney(amount) === null || cents <= 0) return setError('Enter how much it is, like 120.00.');
          if (!due) return setError('Enter when it is due.');
          next('wait');
        }}>
          <Field label="What is it?" value={label} onValue={setLabel} />
          <MoneyField label="How much?" value={amount} onValue={setAmount} />
          <Field label="When is it due?" type="date" value={due} onValue={setDue} />
        </Form>
      </Screen>
    );
  }
  if (stage === 'wait') {
    const nextDay = sessionDay(state.nextSession, state.settings.schedule);
    return (
      <Screen title={`Can ${label.trim()} wait?`}>
        <p>{state.session ? 'A bill session is open now.' : `The next bill session is around ${showDate(nextDay)}.`} This is due {showDate(due)}.</p>
        {!state.session && due < nextDay && <Notice>That is before the next session, so it may be late if it waits.</Notice>}
        <button className="primary" onClick={() => next('source')}>No, pay it now</button>
        <button onClick={() => next('later')}>Yes, add it to the next session</button>
        <button onClick={() => next('what')}>Go back</button>
      </Screen>
    );
  }
  if (stage === 'later') {
    const bill: BillInput = {
      name: label.trim(), category: null, website: null, phone: null, notes: null, autopay: false, priority: 'required', everyMonths: null, nextDue: due, dueDay: dayOf(due),
      expectedCents: cents, amountIsEstimate: true, balanceCents: null, paidFrom: 'checking', saveAhead: false, heldIn: null, leadDays: [7, 3], consequence: null,
    };
    return (
      <Screen title="Add it for later">
        <p>{label.trim()}, {formatMoney(cents)}, due {showDate(due)}. It joins the session for that date, and you will be reminded a week before.</p>
        <Problem text={error} />
        <button className="primary" disabled={busy} onClick={() => void save('POST', '/api/bills', bill, () => next('added'))}>Add it</button>
        <button disabled={busy} onClick={() => next('wait')}>Go back</button>
      </Screen>
    );
  }
  if (stage === 'added') return <Screen title="Added"><p className="good"><strong>✓ {label.trim()} is on the list.</strong></p><a className="button primary" href="#/">Done</a></Screen>;
  if (stage === 'again') {
    return (
      <Screen title="Will it come back?">
        <p className="good"><strong>✓ {label.trim()} is recorded.</strong></p>
        <a className="button primary" href="#/">No, one time only</a>
        <a className="button" href="#/bills/new" onClick={() => setDraft({ name: label.trim(), cents })}>Yes, make it a regular bill</a>
      </Screen>
    );
  }
  const checkingCents = parseMoney(checking);
  const kept = protectedMoney(state);
  const sources = sourcesFor({ amountCents: cents, checkingCents: checkingCents ?? 0, unclearedCents: state.unclearedCents, ...kept, funds: state.funds })
    .filter((s) => (s.kind === 'checking' || s.kind === 'living' ? checkingCents !== null : state.funds.some((f) => f.kind === s.kind)));
  const fund = state.funds.find((f) => f.kind === source);
  const chosen = sources.find((s) => s.kind === source);
  const others = [
    ...state.accounts.filter((a) => a.type === 'checking' && a.id !== state.billsFrom && state.billsFrom !== null)
      .map((a) => [`account:${a.id}`, a.name, a.balanceOn ? `About ${formatMoney(a.balanceCents - goneFrom(state, a))} there.` : 'Its balance is not entered yet.'] as const),
    ['untracked', UNTRACKED, 'It is recorded as paid. No balance in Duewright changes.'] as const,
  ];
  return (
    <Screen title={`Pay ${label.trim()}, ${formatMoney(cents)}`}>
      <Form busy={busy} error={error} action="Record it as paid" goBack={() => next('wait')} onSubmit={() => {
        if (!chosen && !elsewhere) return setError('Choose where the money comes from.');
        void save('POST', '/api/one-offs', { id, label, amountCents: cents, source: elsewhere ? 'checking' : source, paidOn, payerId, confirmation: null, ...(elsewhere && { paidFrom: elsewhere }) }, () => next('again'));
      }}>
        <MoneyField label="How much is in checking right now?" hint={`${billsFromHint(state)}${formatMoney(state.unclearedCents)} of payments and transfers has not left it yet, and ${formatMoney(kept.unpaidCents)} is for bills and savings not paid yet. Both are kept back.`}
          value={checking} onValue={setChecking} />
        <fieldset>
          <legend>Where should the money come from?</legend>
          {sources.map((s) => (
            <label className="check" key={s.kind}>
              <input type="radio" name="source" checked={source === s.kind} onChange={() => { setSource(s.kind); setElsewhere(''); }} disabled={!s.coversIt && (s.kind === 'unexpected' || s.kind === 'emergency')} />
              <span>{NAMES[s.kind]}<small>{formatMoney(s.availableCents)} there. {s.coversIt ? `${formatMoney(s.remainingCents)} would be left.` : `⚠ ${formatMoney(-s.remainingCents)} short.`}</small></span>
            </label>
          ))}
          {others.map(([key, name, hint]) => (
            <label className="check" key={key}>
              <input type="radio" name="source" checked={elsewhere === key} onChange={() => { setElsewhere(key); setSource(null); }} />
              <span>{name}<small>{hint}</small></span>
            </label>
          ))}
        </fieldset>
        {chosen && !chosen.coversIt && <Notice>This would use money that already has another job.</Notice>}
        {fund && <Notice>That money is in {state.accounts.find((a) => a.id === fund.accountId)?.name}. Pay from there, or move it to checking first.</Notice>}
        {source === 'emergency' && <Notice>Each session will remind you until the emergency fund is filled back up.</Notice>}
        <Select label="Who paid?" value={payerId} onValue={setPayerId} options={state.people.map((p) => [p.id, p.name])} />
        <Field label="Date paid" type="date" max={state.today} value={paidOn} onValue={setPaidOn} />
      </Form>
    </Screen>
  );
}
