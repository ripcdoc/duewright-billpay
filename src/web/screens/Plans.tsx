import { useState } from 'react';
import type { ReactNode } from 'react';
import { allocate, differenceByStep, effectivePlan, formatMoney, isMonthly, parseMoney, planForSession, projectTo, sessionAfter, STEPS, sum } from '../../money/index.ts';
import type { Allocation, PlanSettings, Step } from '../../money/index.ts';
import { Icon } from '../icons.tsx';
import { backTo } from '../nav.ts';
import { asText, Bar, Field, Form, MoneyField, Notice, Problem, period, readAmounts, Row, Screen, Select, showSession, useApp, useSave } from '../ui.tsx';
import { refilled, RefillNote } from './Refill.tsx';

const NAMES = { living: 'Living money', holiday: 'Holiday or special set-aside', unexpected: 'Unexpected expenses', emergency: 'Emergency fund', extra: 'Extra card payment' };
export type Texts = Record<keyof typeof NAMES, string> & { mode: 'rest' | 'fixed' };

export const toTexts = (s: PlanSettings): Texts => ({
  living: asText(s.livingCents), holiday: asText(s.holidayCents), unexpected: asText(s.unexpectedCents), emergency: asText(s.emergencyCents),
  mode: s.extraCard.mode, extra: s.extraCard.mode === 'fixed' ? asText(s.extraCard.cents) : '',
});
export function toSettings({ mode, ...texts }: Texts, fail: (m: string) => void): PlanSettings | null {
  const a = readAmounts(texts, NAMES, parseMoney, fail);
  return a && {
    livingCents: a.living, holidayCents: a.holiday, unexpectedCents: a.unexpected, emergencyCents: a.emergency,
    extraCard: mode === 'rest' ? { mode } : { mode, cents: a.extra },
  };
}

/** Shown while a plan keeps nothing back for everyday spending, because the rest can then all go to the cards. */
export function LivingNote({ settings, children }: { settings: PlanSettings | null; children?: ReactNode }) {
  const { state } = useApp();
  if (settings?.livingCents !== 0) return null;
  const toCards = settings.extraCard.mode === 'rest' && state.cards.some((c) => c.endDate === null);
  return (
    <Notice><strong>No living money is kept back.</strong> Nothing is set aside for groceries, gas and everyday spending{toCards && ', so everything left after bills goes to your credit cards'}. {children}</Notice>
  );
}

/** Set-aside amounts, and the savings goal each one goes to. */
const GOALS = ['holiday', 'unexpected', 'emergency'] as const;

/**
 * An amount with no savings goal to go to is not asked for. One that is already in the plan still shows, because it keeps money back in checking.
 * Give it a `key` that changes with the plan, so a box does not disappear while someone empties it.
 */
export function PlanFields({ texts, onChange }: { texts: Texts; onChange: (texts: Texts) => void }) {
  const { state } = useApp();
  const hasGoal = (kind: (typeof GOALS)[number]) => state.funds.some((f) => f.kind === kind);
  const [atFirst] = useState(() => GOALS.filter((k) => hasGoal(k) || parseMoney(texts[k]) !== 0));
  const goalField = (kind: (typeof GOALS)[number], hint?: string) => (hasGoal(kind) || atFirst.includes(kind)) && (
    <MoneyField label={NAMES[kind]} hint={hasGoal(kind) ? hint : 'There is no savings goal for this, so the money stays in checking. Enter 0 to stop keeping it back.'} value={texts[kind]} onValue={set(kind)} />
  );
  const set = (key: keyof Texts) => (value: string) => onChange({ ...texts, [key]: value });
  return (
    <>
      <MoneyField label="Living money to keep back" hint="Groceries, gas and everyday spending." value={texts.living} onValue={set('living')} />
      {goalField('holiday')}
      {goalField('unexpected')}
      {goalField('emergency', 'Stops by itself when the fund reaches its goal.')}
      <Select label="Extra card payment" value={texts.mode} onValue={set('mode')} options={[['rest', 'Whatever is left'], ['fixed', 'A set amount']]} />
      {texts.mode === 'fixed' && <MoneyField label="How much extra?" value={texts.extra} onValue={set('extra')} />}
    </>
  );
}

const summary = (s: PlanSettings) => [
  `Living ${formatMoney(s.livingCents)}`, s.holidayCents && `holiday ${formatMoney(s.holidayCents)}`,
  s.extraCard.mode === 'rest' ? 'the rest to cards' : `${formatMoney(s.extraCard.cents)} extra to cards`,
].filter(Boolean).join(' · ');

function WholeMonth() {
  const { schedule } = useApp().state.settings;
  return isMonthly(schedule) ? null : <Notice>These amounts are for a whole month. You are paid more often, so each payday takes its share.</Notice>;
}

export function Plans() {
  const { state } = useApp();
  return (
    <Screen title="Monthly plans">
      <p>A plan decides what happens to money left after bills, card minimums and save-ahead. It can never reduce those.</p>
      <WholeMonth />
      <div className="rows">{state.plans.map((p) => <Row key={p.id} href={`/plans/${p.id}`} title={p.name} detail={summary(p.settings)} />)}</div>
      <a className="button primary" href="#/plans/new">Create a plan</a>
    </Screen>
  );
}

export function PlanForm({ id, copyOf }: { id: string | null; copyOf: string | null }) {
  const { state } = useApp();
  const old = state.plans.find((p) => p.id === (id ?? copyOf));
  const { busy, error, setError, save } = useSave();
  const [name, setName] = useState(id ? old?.name ?? '' : old ? `${old.name} copy` : '');
  const [texts, setTexts] = useState(() => toTexts(old?.settings
    ?? { livingCents: 0, holidayCents: 0, unexpectedCents: 0, emergencyCents: 0, extraCard: { mode: 'rest' } }));
  return (
    <Screen title={id ? `Plan: ${old?.name ?? 'not found'}` : 'New plan'} back={backTo('/plans')}>
      <Form busy={busy} error={error} action="Save this plan" onSubmit={() => {
        if (!name.trim()) return setError('Enter a name for this plan.');
        const settings = toSettings(texts, setError);
        if (settings) void save(id ? 'PUT' : 'POST', id ? `/api/plans/${id}` : '/api/plans', { name, settings }, backTo('/plans'));
      }}>
        <WholeMonth />
        <Field label="Plan name" value={name} onValue={setName} />
        <PlanFields texts={texts} onChange={setTexts} />
        {!state.funds.some((f) => f.kind !== 'bill') && <p className="hint">To put money aside for emergencies, surprises or holidays too, first add a goal for it under <a href="#/savings">Savings</a>. Its amount then shows here.</p>}
        <LivingNote settings={toSettings(texts, () => {})}>Enter what an ordinary month needs above.</LivingNote>
      </Form>
      {id && <a className="button" href={`#/plans/new/${id}`}>Make a copy</a>}
    </Screen>
  );
}

const STEP_NAMES: Record<Step, string> = {
  survival: 'Bills that come first', required: 'Required bills and card minimums', saveAhead: 'Saving ahead for big bills', flexible: 'Flexible bills',
  living: 'Living money', nextPayday: 'Kept for later paydays', holiday: 'Holiday or special set-aside', unexpected: 'Unexpected expenses and emergency fund', extraCard: 'Extra card payments',
};

/** Keeps only what differs from the saved plan, so later edits to the plan still count. */
export function changesFrom(plan: PlanSettings, month: PlanSettings): Partial<PlanSettings> {
  const changed = (Object.keys(plan) as Array<keyof PlanSettings>).filter((k) => JSON.stringify(plan[k]) !== JSON.stringify(month[k]));
  return Object.fromEntries(changed.map((k) => [k, month[k]]));
}

/** The answer first: is the month covered, and what is left. */
export function MonthSummary({ month, plan, result }: { month: string; plan: { name: string }; result: Allocation }) {
  const title = `${showSession(month)} with ${plan.name}`;
  if (result.shortfallCents > 0) {
    return (
      <section className="card" aria-live="polite">
        <h2>{title}</h2>
        <p className="figure short-by"><Icon name="warning" size={1.75} />Short by {formatMoney(result.shortfallCents)}.</p>
        <p>This money does not cover every required item. Nothing is skipped for you. Each item it does not reach is marked below.</p>
        <p className="row-top"><strong>Money in</strong><span className="amount">{formatMoney(result.moneyInCents)}</span></p>
      </section>
    );
  }
  return (
    <section aria-live="polite">
      <div className="panel">
        <h2>{title}</h2>
        <p className="row-top"><span>Money in</span><span className="amount figure">{formatMoney(result.moneyInCents)}</span></p>
        <p className="row-top"><span>Left over</span><span className="amount">{formatMoney(result.leftCents)}</span></p>
      </div>
      <p className="good"><strong>✓ Bills, minimums and savings are covered.</strong></p>
    </section>
  );
}

/** Where one month's money goes: every item, what is short, what to move, and how it differs from Normal. */
export function MonthResult({ result, baseline, normalName, isLater = false }: { result: Allocation; baseline: Allocation; normalName: string; isLater?: boolean }) {
  const { state } = useApp();
  const diff = differenceByStep(result, baseline);
  const homeless = result.lines.filter((l) => l.kind === 'fund' && l.step !== 'saveAhead' && l.assignedCents > 0 && !state.funds.some((f) => f.id === l.refId));
  /** Two goals share this step. Only the ones in use are named. */
  const inUse = (['unexpected', 'emergency'] as const).filter((k) => state.funds.some((f) => f.kind === k)
    || [result, baseline].some((r) => r.lines.some((l) => l.kind === 'fund' && l.label === NAMES[k] && l.neededCents > 0)));
  const stepName = (s: Step) => (s === 'unexpected' && inUse.length === 1 ? NAMES[inUse[0]!] : STEP_NAMES[s]);
  const differs = STEPS.filter((s) => diff[s] !== 0);
  return (
    <>
      {STEPS.map((step) => {
        const lines = result.lines.filter((l) => l.step === step && (l.neededCents > 0 || l.fromSavingsCents > 0 || l.outsideCents > 0));
        const total = sum(lines.map((l) => l.assignedCents));
        return lines.length > 0 && (
          <section key={step} className="rows">
            <div className={step === 'survival' ? 'group first' : 'group'}>
              <h2>{stepName(step)}</h2><span className="amount">{formatMoney(total)}</span>
              <Bar part={total} whole={result.moneyInCents} />
            </div>
            {lines.map((l, i) => (
              <div key={i} className="row">
                <span className="row-main">
                  <span className="row-top"><span>{l.label}{l.kind === 'cardMinimum' && ' (minimum)'}</span><span className="amount">{formatMoney(l.assignedCents)}</span></span>
                  {l.dates !== undefined && <small>{l.dates === 1 ? '1 due date' : `${l.dates} due dates`}</small>}
                  {l.fromSavingsCents > 0 && <small>{formatMoney(l.fromSavingsCents)} comes from its savings</small>}
                  {l.kind === 'hold' && <small>Stays in checking. Bills on the paydays ahead need more than those paychecks usually bring.</small>}
                  {l.outsideCents > 0 && <small>{formatMoney(l.outsideCents)} is paid from somewhere else</small>}
                  {l.unfundedCents > 0 && <small className="short">⚠ Short by {formatMoney(l.unfundedCents)} of {formatMoney(l.neededCents)}</small>}
                </span>
              </div>
            ))}
          </section>
        );
      })}
      <section className="card">
        <p className="row-top"><strong>Left over</strong><span className="amount">{formatMoney(result.leftCents)}</span></p>
        {homeless.length > 0 && (
          <Notice>{homeless.map((l) => l.label).join(' and ')} {homeless.length > 1 ? 'have' : 'has'} no place to go yet. <a href="#/funds/new">Add it to your savings</a> so it is tracked. Until then, keep it in checking. It is never offered to a card.</Notice>
        )}
        {Object.keys(result.transfers).length > 0 && (
          <><h3>Move into savings</h3>
            <ul>{Object.entries(result.transfers).map(([id, cents]) => <li key={id}><strong>{formatMoney(cents)}</strong> to {state.accounts.find((a) => a.id === id)?.name}</li>)}</ul></>
        )}
        {differs.length > 0 && (
          <><h3>Compared with {normalName}</h3>
            <ul>{differs.map((s) => <li key={s}>{stepName(s)}: {diff[s] > 0 ? 'up' : 'down'} {formatMoney(Math.abs(diff[s]))}</li>)}</ul></>
        )}
        <p className="hint">Bill amounts are estimates.{isLater && ' This assumes everything before it goes to plan, with card balances as they are today.'}</p>
      </section>
    </>
  );
}

export function MonthScreen() {
  const { state } = useApp();
  const { schedule, paycheckCents } = state.settings;
  const { busy, error, setError, save } = useSave();
  const first = state.nextSession;
  const [month, setMonth] = useState(first);
  const saved = (m: string) => state.monthPlans.find((p) => p.month === m);
  const planFor = (id: string | undefined) => state.plans.find((p) => p.id === id) ?? state.plans.find((p) => p.id === 'normal') ?? state.plans[0]!;
  const share = (s: PlanSettings) => planForSession(s, schedule);
  const sessions = Array.from({ length: 12 }).reduce<string[]>((all) => [...all, sessionAfter(all.at(-1)!, schedule)], [first]);
  const usual = (m: string, id: string | undefined) => refilled(state, share(planFor(id).settings), sessions.indexOf(m));
  const textsFor = (m: string) => toTexts(effectivePlan(usual(m, saved(m)?.planId), saved(m)?.overrides));
  const [planId, setPlanId] = useState(planFor(saved(first)?.planId).id);
  const [texts, setTexts] = useState(() => textsFor(first));
  const [startsAtZero] = useState(() => parseMoney(texts.living) === 0);
  const [money, setMoney] = useState('');
  const [isSaved, setIsSaved] = useState(false);

  const plan = planFor(planId);
  let invalid: string | null = null;
  const settings = toSettings(texts, (m) => { invalid ??= m; });
  const checkingCents = parseMoney(money);
  const normal = planFor('normal');
  const ahead = projectTo(state.bills, state.funds, first, month, schedule);
  const cards = state.cards.filter((c) => c.endDate === null);
  const work = (s: PlanSettings) => allocate({
    session: month, schedule, paycheckCents, checkingCents: checkingCents!, unclearedCents: 0, bills: ahead.bills, funds: ahead.funds, cards, plan: s, cardOrder: state.settings.cardOrder,
  });
  const result = settings && checkingCents !== null ? work(settings) : null;

  return (
    <Screen title="Plan a month" wide>
      <div className="page-grid">
        <div className="stack">
          <Select label={`Which ${period(state)}?`} value={month} options={sessions.map((m) => [m, showSession(m)])}
            onValue={(m) => { setMonth(m); setPlanId(planFor(saved(m)?.planId).id); setTexts(textsFor(m)); setIsSaved(false); setError(null); }} />
          <Select label="Which plan?" value={planId} options={state.plans.map((p) => [p.id, p.name])}
            onValue={(id) => { setPlanId(id); setTexts(toTexts(usual(month, id))); setIsSaved(false); }} />
          <MoneyField label={isMonthly(schedule) ? 'Money in checking on bill day' : 'Money in checking on that payday'} hint="Your best guess, after earlier payments have cleared. It is only used for this preview and is not saved." value={money} onValue={setMoney} />
          <LivingNote settings={settings}>Enter an amount below, or <a href={`#/plans/${plan.id}`}>set it for every month</a>.</LivingNote>
          <RefillNote settings={settings} />
          <details open={startsAtZero}>
            <summary>Change amounts for this {period(state)} only</summary>
            <PlanFields key={`${month} ${planId}`} texts={texts} onChange={(t) => { setTexts(t); setIsSaved(false); }} />
          </details>
          {money.trim() === '' && <p className="hint">Enter an amount to see where the money would go.</p>}
          {money.trim() !== '' && checkingCents === null && <Problem text="That is not a clear amount. Type it like 1200.00." />}
          {result && <MonthSummary month={month} plan={plan} result={result} />}
        </div>
        <div className="stack">
          {result && <MonthResult result={result} baseline={work(share(normal.settings))} normalName={normal.name} isLater={month !== first} />}
          <Problem text={error ?? (settings ? null : invalid)} />
          <button className="primary" disabled={busy || !settings} onClick={() => settings && void save('PUT', `/api/months/${month}`,
            { planId, overrides: changesFrom(usual(month, plan.id), settings) }, () => setIsSaved(true))}>
            Use this plan for {showSession(month)}
          </button>
          <p role="status">{isSaved ? `✓ Saved. ${showSession(month)} will use ${plan.name}.` : ''}</p>
        </div>
      </div>
    </Screen>
  );
}
