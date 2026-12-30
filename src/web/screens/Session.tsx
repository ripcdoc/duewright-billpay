import { useEffect, useState } from 'react';
import {
  activeDue, addDays, allocate, amountDue, cardMinimum, contributionsFor, effectivePlan, formatMoney, keptFor, isCardInSession, isFrequent, isMonthly, isWeekly, owedFor, parseMoney, payingSession, planForSession, sessionAfter,
} from '../../money/index.ts';
import type { PlanSettings } from '../../money/index.ts';
import type { SessionState } from '../../server/session.ts';
import type { AppState, CardRecord } from '../../server/store.ts';
import { api } from '../api.ts';
import { comeBackTo, go, setPracticing } from '../nav.ts';
import { asksBillAccount, asText, billsFromHint, Check, Field, Form, goneFrom, MoneyField, Notice, period, Problem, Row, Screen, Select, showDate, showSession, useApp, useSave } from '../ui.tsx';
import { LimitNote } from './Cards.tsx';
import { asksToUpdate, PayItem, UpdateExpected } from './Pay.tsx';
import { changesFrom, LivingNote, MonthResult, MonthSummary, PlanFields, toSettings, toTexts } from './Plans.tsx';
import { refilled, RefillNote } from './Refill.tsx';
import { PlannedAmounts } from './Regular.tsx';
import { FollowUps } from './Reminders.tsx';
import { BalanceEditor, BillAccountQuestion, LeftChecking } from './Savings.tsx';

const REPORT_EVERY_MS = 45_000;
/** Tells the server this screen is open, and learns whether the other person has it open too. */
function useOthers(isOpen: boolean): string[] {
  const [others, setOthers] = useState<string[]>([]);
  useEffect(() => {
    if (!isOpen) return;
    const report = () => {
      if (document.visibilityState === 'visible') void api<{ others: string[] }>('POST', '/api/session/open', { open: true }).then((r) => setOthers(r.others), () => {});
    };
    report();
    const timer = setInterval(report, REPORT_EVERY_MS);
    return () => {
      clearInterval(timer);
      void api('POST', '/api/session/open', { open: false }).catch(() => {});
    };
  }, [isOpen]);
  return others;
}

/** The questions before paying starts, one per screen. */
const questionsFor = (state: AppState): string[] => [
  'checking', ...(state.uncleared.some((u) => u.accountId === state.billsFrom) ? ['cleared'] : []),
  ...state.cards.filter((c) => c.endDate === null && c.notPaying?.mode !== 'none' && isCardInSession(c, state.nextSession, state.settings.schedule)).map((c) => `card:${c.id}`),
  ...state.accounts.filter((a) => a.type !== 'checking').map((a) => `account:${a.id}`),
  'new', 'plan',
];

export function Session() {
  const { state } = useApp();
  const { session } = state;
  const others = useOthers(session !== null);
  useEffect(() => comeBackTo('/session'), []);
  if (!session) return <Start />;
  const questions = questionsFor(state);
  const at = questions.indexOf(session.step);
  const paying = session.items !== null && ['pay', 'transfer', 'finish'].includes(session.step);
  // A card or account removed meanwhile has no question any more, so carry on after the balances.
  const step = paying ? session.step : at >= 0 ? session.step : 'new';
  return (
    <div className="stack">
      <p className="hint">{showSession(session.month)} bill session · {session.payer.name} is paying{paying ? '' : ` · question ${questions.indexOf(step) + 1} of ${questions.length}`}</p>
      {others.length > 0 && (
        <Notice><strong>{others.join(' and ')} {others.length > 1 ? 'have' : 'has'} this session open too.</strong> Agree who records the payments, so nothing is paid twice.</Notice>
      )}
      {paying
        ? step === 'pay' ? <PayStep session={session} /> : step === 'transfer' ? <TransferStep session={session} /> : <FinishStep session={session} />
        : <Question key={step} step={step} questions={questions} session={session} />}
    </div>
  );
}

function Start() {
  const { state, setState } = useApp();
  const { busy, error, run } = useSave();
  const { schedule } = state.settings;
  const current = isMonthly(schedule) ? state.today.slice(0, 7) : payingSession(state.today, schedule);
  const months = [...new Set([state.nextSession, current, sessionAfter(current, schedule)])].filter((m) => !state.completedMonths.includes(m)).sort();
  const [month, setMonth] = useState(state.nextSession);
  const [payerId, setPayerId] = useState(state.me.id);
  const start = (practice: boolean) => run(async () => {
    if (practice && !state.practice) {
      await api('POST', '/api/practice/start', {});
      setPracticing(true);
    }
    setState(await api('POST', '/api/session', { month, payerId }));
  });
  return (
    <Screen title="Start a bill session" back="/">
      <p>It asks one thing at a time and saves as you go. You can stop whenever you like and carry on later.</p>
      <Select label={`Which ${period(state)} is it for?`} value={month} onValue={setMonth} options={months.map((m) => [m, showSession(m)])} />
      <Select label="Who is paying today?" value={payerId} onValue={setPayerId} options={state.people.map((p) => [p.id, p.name])} />
      <Problem text={error} />
      <button className="primary" disabled={busy} onClick={() => void start(false)}>{state.practice ? 'Start practicing' : 'Start for real'}</button>
      {!state.practice && <button disabled={busy} onClick={() => void start(true)}>Practice first</button>}
      {!state.practice && <p className="hint">Practice uses a copy. Nothing you do there changes your real records.</p>}
    </Screen>
  );
}

function Question({ step, questions, session }: { step: string; questions: string[]; session: SessionState }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const next = questions[questions.indexOf(step) + 1] ?? 'plan';
  const previous = questions[questions.indexOf(step) - 1];
  const goOn = (extra: object = {}) => save('PUT', '/api/session/step', { step: next, ...extra });
  const [kind, id] = step.split(':');
  const card = state.cards.find((c) => c.id === id);
  const account = state.accounts.find((a) => a.id === id);
  return (
    <>
      {kind === 'checking' && <CheckingQuestion session={session} busy={busy} error={error} fail={setError} onDone={(checkingCents, includesEmergency) => void goOn({ checkingCents, ...(includesEmergency !== null && { includesEmergency }) })} />}
      {kind === 'cleared' && <ClearedQuestion busy={busy} error={error} onDone={(clearedIds) => void goOn({ clearedIds })} />}
      {kind === 'card' && card && <CardQuestion card={card} busy={busy} error={error} fail={setError} onDone={(balanceCents, minimumCents, statementCents) => void goOn({ card: { id: card.id, balanceCents, minimumCents, statementCents } })} />}
      {kind === 'account' && account && <><h1>{account.name}</h1><BalanceEditor account={account} action="Next" onSaved={() => void goOn()} /></>}
      {kind === 'new' && (
        <>
          <h1>Any new or unexpected bills?</h1>
          <p>Think about the mail, email and anything that broke. Add it now, and it joins the list if it is due before the next session.</p>
          <a className="button" href="#/bills/new">Add a bill</a>
          <details>
            <summary>Not sure about something?</summary>
            <p>Set it aside here. It stays on the home screen until someone deals with it.</p>
            <FollowUps />
          </details>
          <a className="button" href="#/catch-up">Something was already paid</a>
          <a className="button" href="#/not-paying">We decided not to pay something</a>
          <Problem text={error} />
          <button className="primary" disabled={busy} onClick={() => void goOn()}>That's everything</button>
        </>
      )}
      {kind === 'plan' && <PlanStep session={session} />}
      <details>
        <summary>Stop or go back</summary>
        {previous && <button disabled={busy} onClick={() => void save('PUT', '/api/session/step', { step: previous })}>Back to the last question</button>}
        <a className="button" href="#/">Stop here and carry on later</a>
        {session.canChangePlan && <button disabled={busy} onClick={() => void save('POST', '/api/session/cancel', undefined, '/')}>Cancel this session</button>}
      </details>
    </>
  );
}

type Ask = { busy: boolean; error: string | null };
function CheckingQuestion({ session, busy, error, fail, onDone }: Ask & { session: SessionState; fail: (m: string) => void; onDone: (cents: number, includesEmergency: boolean | null) => void }) {
  const { state } = useApp();
  const { emergencyCents } = session;
  const [included, setIncluded] = useState(session.checkingCents !== null && emergencyCents > 0 && session.addedCents === 0 ? 'yes' : '');
  const [text, setText] = useState(asText(session.checkingCents));
  if (asksBillAccount(state)) return <BillAccountQuestion />;
  return (
    <>
      <h1>How much is in checking right now?</h1>
      <Form busy={busy} error={error} action="Next" onSubmit={() => {
        const cents = parseMoney(text);
        if (cents === null) return fail('Enter the balance your bank shows, like 1200.00.');
        if (emergencyCents > 0 && !included) return fail('Say whether the emergency money is in that balance.');
        onDone(cents, emergencyCents > 0 ? included === 'yes' : null);
      }}>
        <MoneyField label="Checking balance" value={text} onValue={setText} autoFocus
          hint={`${billsFromHint(state)}Use the balance the bank shows. Leave out any overdraft cushion.`} />
        {emergencyCents > 0 && (
          <Select label={`Is the ${formatMoney(emergencyCents)} of emergency money in that balance?`} hint="You chose to use it for this session. It is counted once either way." value={included} onValue={setIncluded}
            options={[['', 'Choose an answer'], ['no', 'No, it has not arrived yet'], ['yes', 'Yes, the balance includes it']]} />
        )}
      </Form>
    </>
  );
}

function ClearedQuestion({ busy, error, onDone }: Ask & { onDone: (ids: string[]) => void }) {
  const { billsFrom } = useApp().state;
  const [ticked, setTicked] = useState<string[]>([]);
  return (
    <>
      <h1>Which of these have left your account?</h1>
      <p>Look at the bank's list. Anything you leave unticked is kept back, so it isn't spent twice.</p>
      <LeftChecking accountId={billsFrom} ticked={ticked} onTicked={setTicked} />
      <Problem text={error} />
      <button className="primary" disabled={busy} onClick={() => onDone(ticked)}>Next</button>
    </>
  );
}

function CardQuestion({ card, busy, error, fail, onDone }: Ask & { card: CardRecord; fail: (m: string) => void; onDone: (balance: number, minimum: number, statement: number | null) => void }) {
  const [balance, setBalance] = useState(asText(card.balanceCents));
  // What was already paid toward it is no longer asked for.
  const minimumLeft = Math.max(0, card.minimumCents - (card.partPaidCents ?? 0));
  const [minimum, setMinimum] = useState(asText(minimumLeft));
  const [statement, setStatement] = useState('');
  return (
    <>
      <h1>{card.name}</h1>
      {card.website && <p><a href={card.website} target="_blank" rel="noreferrer">Open the card's website</a> to see today's numbers.</p>}
      <Form busy={busy} error={error} action="Next" onSubmit={() => {
        const [b, m] = [parseMoney(balance), parseMoney(minimum)];
        if (b === null || b < 0) return fail('Enter the balance, like 300.00.');
        if (m === null || m < 0) return fail('Enter the minimum payment, like 25.00.');
        const s = statement.trim() === '' ? null : parseMoney(statement);
        if (statement.trim() !== '' && (s === null || s < 0)) return fail('Enter the statement balance, like 120.00, or leave it empty.');
        onDone(b, m === minimumLeft ? card.minimumCents : m, s);
      }}>
        <MoneyField label="Current balance" value={balance} onValue={setBalance} />
        <MoneyField label="Minimum payment due" value={minimum} onValue={setMinimum} />
        <MoneyField label="Statement balance (optional)" hint="The amount the card's site says to pay to avoid interest." value={statement} onValue={setStatement} />
      </Form>
    </>
  );
}

function PlanStep({ session }: { session: SessionState }) {
  const { state } = useApp();
  const { schedule, paycheckCents } = state.settings;
  const share = (s: PlanSettings) => planForSession(s, schedule);
  const word = period(state);
  const { busy, error, setError, save } = useSave();
  const chosen = state.monthPlans.find((m) => m.month === session.month);
  const planById = (id: string | undefined) => state.plans.find((p) => p.id === id) ?? state.plans.find((p) => p.id === 'normal') ?? state.plans[0]!;
  const [planId, setPlanId] = useState(planById(chosen?.planId).id);
  const [texts, setTexts] = useState(() => toTexts(effectivePlan(refilled(state, share(planById(chosen?.planId).settings)), chosen?.overrides)));
  const [startsAtZero] = useState(() => parseMoney(texts.living) === 0);
  const [less, setLess] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState(false);
  const [extra, setExtra] = useState('');
  const plan = planById(planId);
  const cards = state.cards.filter((c) => c.endDate === null);
  const contributions = contributionsFor(state.bills, state.funds, session.month, schedule);
  let problem: string | null = null;
  const settings = toSettings(texts, (m) => { problem ??= m; });
  const saveAhead: Record<string, number> = {};
  for (const c of contributions) {
    const text = less[c.billId];
    if (text === undefined) continue;
    const cents = parseMoney(text);
    if (cents === null || cents < 0) problem ??= `The amount to save for ${c.label} is not clear. Type it like 45.00.`;
    else if (cents < c.amountCents) saveAhead[c.billId] = cents;
  }
  const work = (s: typeof settings, saving: Record<string, number>) => s && allocate({
    session: session.month, schedule, paycheckCents, checkingCents: (session.checkingCents ?? 0) + session.addedCents, unclearedCents: state.unclearedCents,
    bills: state.bills, funds: state.funds, cards, plan: s, cardOrder: state.settings.cardOrder, confirmedSaveAhead: saving,
  });
  /** Something paid from living money earlier in this session has already used some of it. */
  const lessSpent = (s: PlanSettings) => ({ ...s, livingCents: Math.max(0, s.livingCents - session.livingSpentCents) });
  const result = problem ? null : work(settings && lessSpent(settings), saveAhead);
  const normal = planById('normal');
  const change = () => setAccepted(false);
  const emergency = state.funds.find((f) => f.kind === 'emergency');
  const needsYes = result !== null && (result.shortfallCents > 0 || result.savingLess.length > 0);
  const close = contributions.filter((c) => c.aboveEvenPaceCents > 0);

  return (
    <>
      <h1>Choose this {word}'s plan</h1>
      <p>Checking {formatMoney(session.checkingCents ?? 0)}{session.addedCents > 0 && ` + ${formatMoney(session.addedCents)} emergency money`}{state.unclearedCents > 0 && ` − ${formatMoney(state.unclearedCents)} not cleared yet`}</p>
      <Select label="Which plan?" value={planId} options={state.plans.map((p) => [p.id, p.name])} onValue={(id) => { setPlanId(id); setTexts(toTexts(refilled(state, share(planById(id).settings)))); change(); }} />
      <LivingNote settings={settings}>Enter an amount below, or <a href={`#/plans/${plan.id}`}>set it for every month</a>.</LivingNote>
      {session.livingSpentCents > 0 && <Notice>{formatMoney(session.livingSpentCents)} of living money is already spent, so this plan keeps back that much less.</Notice>}
      <details open={startsAtZero}>
        <summary>Change amounts for this {word} only</summary>
        <PlanFields key={planId} texts={texts} onChange={(t) => { setTexts(t); change(); }} />
      </details>
      {contributions.length > 0 && (
        <details>
          <summary>Save less for a big bill this {word}</summary>
          {contributions.map((c) => (
            <MoneyField key={c.billId} label={c.label} hint={`Needs ${formatMoney(c.amountCents)} to be ready by ${showDate(c.due)}.`}
              value={less[c.billId] ?? asText(c.amountCents)} onValue={(v) => { setLess((l) => ({ ...l, [c.billId]: v })); change(); }} />
          ))}
        </details>
      )}
      {close.length > 0 && (
        <details>
          <summary>{close.length === 1 ? `${close[0]!.label} needs` : `${close.length} big bills need`} more than usual</summary>
          {close.map((c) => (
            <div key={c.billId}>
              <p><strong>{c.label}</strong> is due {showDate(c.due)}, with {formatMoney(c.expectedCents - c.savedCents)} still to save. That is {formatMoney(c.amountCents)} this {word}.</p>
              {emergency && emergency.balanceCents > 0 && <a className="button" href={`#/move/${emergency.id}/${c.fundId}`}>Use some emergency money for it</a>}
              <a className="button" href={`#/bills/${c.billId}`}>Ask the biller about paying in parts</a>
            </div>
          ))}
        </details>
      )}
      <RefillNote settings={settings} />
      {result && <PlannedAmounts billIds={result.lines.flatMap((l) => (l.kind === 'bill' && l.refId ? [l.refId] : []))} />}
      <LimitNote cards={cards} />
      {result && <MonthSummary month={session.month} plan={plan} result={result} />}
      {result && result.shortfallCents > 0 && (
        <section className="card">
          <h2>Ways to cover {formatMoney(result.shortfallCents)}</h2>
          {emergency && emergency.balanceCents > 0 && (
            <>
              <MoneyField label="Move from the emergency fund" hint={`It has ${formatMoney(emergency.balanceCents)}. You move the money to checking yourself.`} value={extra} onValue={setExtra} />
              <button disabled={busy} onClick={() => {
                const cents = parseMoney(extra);
                if (!cents || cents < 0) return setError('Enter how much emergency money to use, like 50.00.');
                void save('POST', '/api/session/emergency', { cents }, () => setExtra(''));
              }}>Use this much</button>
            </>
          )}
          <a className="button" href="#/not-paying">Mark something Not paying, or pay part</a>
          <p className="hint">You can also save less for a big bill above, or carry on and skip an item when you reach it.</p>
        </section>
      )}
      {result && <MonthResult result={result} baseline={work(lessSpent(share(normal.settings)), {})!} normalName={normal.name} />}
      {result && result.savingLess.length > 0 && (
        <section className="notice">
          <h2>Saving less now means more later</h2>
          <ul>
            {result.savingLess.map((s) => (
              <li key={s.billId}>{state.bills.find((b) => b.id === s.billId)?.name}: {formatMoney(s.assignedCents)} instead of {formatMoney(s.neededCents)}.{' '}
                {s.unsavedAtDueCents > 0 ? `It will be ${formatMoney(s.unsavedAtDueCents)} short when it is due.`
                  : `Later ${word}s go from ${formatMoney(s.laterMonthlyBeforeCents)} to ${formatMoney(s.laterMonthlyAfterCents)}.`}</li>
            ))}
          </ul>
        </section>
      )}
      {needsYes && <Check label="I've seen what is short, and want to go on" checked={accepted} onValue={setAccepted} />}
      <Problem text={error ?? problem} />
      <button className="primary" disabled={busy || !result || (needsYes && !accepted)} onClick={() => settings && void save('POST', '/api/session/plan',
        { planId, overrides: changesFrom(share(plan.settings), settings), saveAhead, acceptShort: accepted })}>Use this plan and start paying</button>
    </>
  );
}

/** Comes every week or two, so what is not paid yet is mostly for dates still to come. */
const isWeeklyItem = (state: AppState, item: { key: string }) => state.bills.some((b) => `bill:${b.id}` === item.key && isWeekly(b));

const STATUS = { pending: 'To do', paid: '✓ Paid', part: 'Part paid', skipped: 'Skipped', notPaying: 'Not paying', notDue: 'Not due in this session any more' };

/** Bills that joined after the plan was agreed. They are paid from their own page. */
function AddedBills({ session }: { session: SessionState }) {
  if (session.added.length === 0) return null;
  return (
    <section>
      <h2>Added after the plan</h2>
      <div className="rows">{session.added.map((a) => <Row key={a.billId} href={`#/pay/bill/${a.billId}`} date={a.due} title={a.label} amount={formatMoney(a.cents)} detail="Pay or record it" goes />)}</div>
      <p className="hint">Due before the next session. They come before anything extra for a card.</p>
    </section>
  );
}

function PayStep({ session }: { session: SessionState }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [ask, setAsk] = useState<{ billId: string; cents: number } | null>(null);
  const [reason, setReason] = useState('');
  const [remindOn, setRemindOn] = useState('');
  const items = session.items!;
  const item = items.find((i) => i.status === 'pending');
  const done = items.filter((i) => i.status !== 'pending').length;
  const after = session.transfers.some((t) => t.status === 'pending') ? 'transfer' : 'finish';
  const step = (name: string) => void save('PUT', '/api/session/step', { step: name });
  const bill = item && state.bills.find((b) => `bill:${b.id}` === item.key);
  const card = item && state.cards.find((c) => `card:${c.id}` === item.key);
  const minimum = card && !item.extraOnly ? cardMinimum(card) : 0;
  const uncovered = item ? (item.kind === 'card' ? Math.max(0, minimum - item.suggestedCents) : item.shortCents) : 0;
  const statement = card?.statementCents;
  const byDate = bill !== undefined && isWeekly(bill);
  const paysStatement = !!statement && item!.suggestedCents >= statement;
  return (
    <>
      {ask ? <UpdateExpected billId={ask.billId} cents={ask.cents} onDone={() => setAsk(null)} />
        : item ? (
          <div key={item.key} className="stack">
            <div>
              <p>{done + 1} of {items.length}</p>
              <span className="steps" aria-hidden="true">{items.map((i) => <span key={i.key} className={i === item ? 'now' : i.status === 'pending' ? '' : 'done'} />)}</span>
            </div>
            <h1>{item.label}</h1>
            <p className="figure">{formatMoney(item.suggestedCents)}</p>
            <p className="hint">{item.kind === 'card'
              ? item.extraOnly ? `Extra, from what is left. Its minimum belongs to a later payday.${paysStatement ? ' This pays the whole statement.' : ''}` : `Minimum ${formatMoney(minimum)}${item.suggestedCents > minimum ? `, plus ${formatMoney(item.suggestedCents - minimum)} extra from what is left` : ''}${paysStatement ? '. This pays the whole statement.' : ''}`
              : byDate ? `${formatMoney(amountDue(bill))} for each date. ${bill.amountIsEstimate ? 'Estimates. Pay the real amounts.' : 'Fixed amount.'}`
              : bill?.amountIsEstimate ? 'Estimate. Pay the real amount.' : 'Fixed amount'}</p>
            {bill && item.dues.length > 0 && item.suggestedCents !== item.plannedCents && <Notice>This bill was changed. The plan had {formatMoney(item.plannedCents)} for it.</Notice>}
            {uncovered > 0 && <p className="problem"><strong>{formatMoney(uncovered)} of this is not covered</strong> by this {period(state)}'s money.</p>}
            {item.kind === 'card' && session.heldBackCents > 0 && session.leftCents > 0 && item.suggestedCents <= minimum && (
              <Notice><strong>No extra is suggested for this card.</strong> Unpaid bills{!isMonthly(state.settings.schedule) && ' and the next paydays'} still need {formatMoney(session.heldBackCents)}.</Notice>
            )}
            {session.leftCents < 0 && <Notice>What is left to do needs {formatMoney(-session.leftCents)} more than there is. Real amounts were higher than planned.</Notice>}
            <PayItem item={{ ...item, sure: item.kind === 'card' || !bill?.amountIsEstimate }} payerId={session.payer.id}
              onPaid={(s, cents, covered, inParts) => { if (!inParts && asksToUpdate(s, item.key, cents, covered)) setAsk({ billId: item.refId, cents }); }} />
            {byDate && (
              <>
                <button disabled={busy} onClick={() => void save('POST', '/api/session/skip', { key: item.key, reason: 'Kept in checking until each date' })}>Pay it later, on {item.dues.length > 1 ? 'each date' : 'its date'}</button>
                <p className="hint">{uncovered > 0 ? 'What there is for it stays' : 'Its money stays'} in checking. After each payment, open this bill and record it.</p>
                <Problem text={error} />
              </>
            )}
            <details>
              <summary>{byDate ? 'Not paying it at all' : 'Not paying it now'}</summary>
              {!byDate && <Form busy={busy} error={error} action={`Skip it this ${period(state)}`} onSubmit={() => {
                if (!reason.trim()) return setError('Enter a short reason, so you both know later.');
                void save('POST', '/api/session/skip', { key: item.key, reason, ...(remindOn && { remindOn }) }, () => { setReason(''); setRemindOn(''); });
              }}>
                <Field label="Why skip it?" hint="It stays owed, and its money is kept for it." value={reason} onValue={setReason} />
                <Field label="Remind me again on" hint="If you like. The due date stays the same. Leave it empty to be reminded as usual." type="date" min={addDays(state.today, 1)} value={remindOn} onValue={setRemindOn} />
              </Form>}
              <a className="button" href={`#/not-paying/${item.refId}`}>Decide not to pay it at all</a>
            </details>
          </div>
        ) : (
          <>
            <h1>{items.length ? 'Every bill is dealt with' : 'No bills are due'}</h1>
            <Problem text={error} />
            <button className="primary" disabled={busy} onClick={() => step(after)}>Next</button>
          </>
        )}
      <AddedBills session={session} />
      <ItemList session={session} />
      <details>
        <summary>Stop or finish early</summary>
        <a className="button" href="#/">Stop here and carry on later</a>
        {session.canChangePlan && <button disabled={busy} onClick={() => step('plan')}>Change the plan</button>}
        {item && <button disabled={busy} onClick={() => step('finish')}>Finish early</button>}
      </details>
    </>
  );
}

/** Where a bill went that was moved past this session. */
function nextDueOf(state: AppState, item: { key: string }): string {
  const due = state.bills.filter((b) => `bill:${b.id}` === item.key).map(activeDue)[0];
  return due ? `. Now due ${showDate(due)}` : '';
}

function ItemList({ session }: { session: SessionState }) {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  if (!session.items!.length) return null;
  return (
    <details>
      <summary>This {period(state)}'s list</summary>
      <Problem text={error} />
      <ul className="log">
        {session.items!.map((i) => (
          <li key={i.key}>
            <strong>{i.label}</strong>: {isWeeklyItem(state, i) && (i.status === 'part' || i.status === 'skipped') ? `${formatMoney(i.paidCents)} paid so far. The other dates are still to pay` : <>{STATUS[i.status]}{i.status === 'paid' && ` ${formatMoney(i.paidCents)}`}{i.status === 'part' && `, ${formatMoney(i.paidCents)} of ${formatMoney(i.plannedCents)}. The rest is still owed`}{i.reason && `. ${i.reason}`}{i.status === 'notDue' && nextDueOf(state, i)}</>}
            {isWeeklyItem(state, i) ? (i.status === 'part' || i.status === 'skipped') && <a className="button" href={`#/pay/${i.kind}/${i.refId}`}>Pay the next one</a>
              : i.status === 'part' && <a className="button" href={`#/pay/${i.kind}/${i.refId}`}>Pay more of it</a>}
            {(i.status === 'paid' || i.status === 'part' || i.status === 'skipped') && <button disabled={busy} onClick={() => void save('POST', '/api/session/undo', { key: i.key }, () => void save('PUT', '/api/session/step', { step: 'pay' }))}>Take this back</button>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function TransferStep({ session }: { session: SessionState }) {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  const t = session.transfers.find((x) => x.status === 'pending');
  const record = (done: boolean) => void save('POST', '/api/session/transfer', { accountId: t!.accountId, done });
  return (
    <>
      {t ? (
        <>
          <h1>Move {formatMoney(t.totalCents)} to {t.accountName}</h1>
          <p>Make one transfer at your bank. It is for:</p>
          <ul>{t.lines.map((l) => <li key={l.fundId}>{l.label}: {formatMoney(l.cents)}</li>)}</ul>
          {session.leftCents < 0 && <Notice>The bills cost more than planned, so {formatMoney(-session.leftCents)} of this is not covered.</Notice>}
          <Problem text={error} />
          <button className="primary" disabled={busy} onClick={() => record(true)}>I've moved it</button>
          <details>
            <summary>Not this {period(state)}</summary>
            <p>Later {period(state)}s will ask for more, so the big bills are still covered.</p>
            <button disabled={busy} onClick={() => record(false)}>Leave it this {period(state)}</button>
          </details>
        </>
      ) : (
        <>
          <h1>Savings are dealt with</h1>
          <Problem text={error} />
          <button className="primary" disabled={busy} onClick={() => void save('PUT', '/api/session/step', { step: 'finish' })}>Next</button>
        </>
      )}
      <a className="button" href="#/">Stop here and carry on later</a>
    </>
  );
}

const BIG_BILL_DAYS = 90;
function FinishStep({ session }: { session: SessionState }) {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  const [sure, setSure] = useState(false);
  const items = session.items!;
  const checking = state.accounts.find((a) => a.id === state.billsFrom && a.balanceOn !== null);
  const later = items.filter((i) => isWeeklyItem(state, i) && (i.status === 'part' || i.status === 'skipped'));
  const by = (status: string) => items.filter((i) => i.status === status && !later.includes(i));
  const open = [...by('pending').map((i) => i.label), ...session.transfers.filter((t) => t.status === 'pending').map((t) => `Move ${formatMoney(t.totalCents)} to ${t.accountName}`)];
  const big = state.bills.flatMap((b) => {
    const due = activeDue(b);
    return !isFrequent(b) && due && due <= addDays(state.today, BIG_BILL_DAYS) ? [{ b, due, saved: state.funds.find((f) => f.billId === b.id)?.balanceCents ?? 0 }] : [];
  });
  return (
    <>
      <h1>{showSession(session.month)}, all together</h1>
      <h2>Paid</h2>
      {by('paid').length ? <ul>{by('paid').map((i) => <li key={i.key}>{i.label}: {formatMoney(i.paidCents)}</li>)}</ul> : <p>Nothing.</p>}
      {session.transfers.filter((t) => t.status === 'done').map((t) => <p key={t.accountId}>✓ {formatMoney(t.totalCents)} moved to {t.accountName}</p>)}
      {by('part').length > 0 && <><h2>Paid in part, the rest still owed</h2><ul>{by('part').map((i) => <li key={i.key}>{i.label}: {formatMoney(i.paidCents)} of {formatMoney(i.plannedCents)}</li>)}</ul></>}
      {by('skipped').length > 0 && <><h2>Skipped, still owed</h2><ul>{by('skipped').map((i) => <li key={i.key}>{i.label}: {i.reason}</li>)}</ul></>}
      {later.length > 0 && <><h2>Still to pay on later dates</h2><ul>{later.map((i) => <li key={i.key}>{i.label}: {formatMoney(i.paidCents)} of {formatMoney(i.plannedCents)} paid. Keep {formatMoney(keptFor(i, i))} in checking for it</li>)}</ul></>}
      {session.added.length > 0 && <><h2>Added after the plan, not paid yet</h2><ul>{session.added.map((a) => <li key={a.billId}><a href={`#/pay/bill/${a.billId}`}>{a.label}</a>: {formatMoney(a.cents)}, due {showDate(a.due)}</li>)}</ul></>}
      <h2>What is left</h2>
      {checking && <p>In checking, after what you recorded: about <strong>{formatMoney(checking.balanceCents - goneFrom(state, checking))}</strong>. The amounts below are part of it.</p>}
      <p>Living money: <strong>{formatMoney(session.livingCents + Math.min(0, session.leftCents))}</strong></p>
      {session.heldCents > 0 && <p>Kept in checking for later paydays: <strong>{formatMoney(session.heldCents)}</strong></p>}
      {session.noPlaceCents > 0 && <p>Set aside, but still in checking: <strong>{formatMoney(session.noPlaceCents)}</strong>. <a href="#/funds/new">Add a savings item</a>, so next time it has a place to go.</p>}
      {session.leftCents > 0 && <p>Not assigned: <strong>{formatMoney(session.leftCents)}</strong></p>}
      {session.leftCents > 0 && session.heldBackCents > 0 && <p>Unpaid bills{!isMonthly(state.settings.schedule) && ' and the next paydays'} still need {formatMoney(session.heldBackCents)}, so keep it for that first.</p>}
      {big.length > 0 && (
        <><h2>Big bills in the next 90 days</h2>
          <ul>{big.map(({ b, due, saved }) => <li key={b.id}>{b.name}, {showDate(due)}: {formatMoney(owedFor(b))}{saved > 0 && `, ${formatMoney(saved)} saved`}</li>)}</ul></>
      )}
      {state.followUps.length > 0 && <><h2>Still to look into</h2><ul>{state.followUps.map((f) => <li key={f.id}>{f.note}</li>)}</ul></>}
      {open.length > 0 && (
        <section className="card">
          <h2>Not done yet</h2>
          <ul>{open.map((o) => <li key={o}>{o}</li>)}</ul>
          <button disabled={busy} onClick={() => void save('PUT', '/api/session/step', { step: by('pending').length ? 'pay' : 'transfer' })}>Go back to these</button>
          <Check label={`Skip these this ${period(state)}`} hint="Bills stay owed and will show as due." checked={sure} onValue={setSure} />
        </section>
      )}
      <Problem text={error} />
      <button className="primary" disabled={busy || (open.length > 0 && !sure)} onClick={() => void save('POST', '/api/session/finish', { skipRest: sure }, '/done')}>Finish the session</button>
      <ItemList session={session} />
    </>
  );
}

export function Done() {
  const { state } = useApp();
  const last = state.completedMonths.at(-1);
  return (
    <Screen title={last ? `${showSession(last)} is done` : 'Done'}>
      <p className="good"><strong>✓ Everything is saved.</strong></p>
      <p>The next session is for {showSession(state.nextSession)}. If something comes up before then, use "Something came up" on the home screen.</p>
      {state.practice && <p>This was practice. Press "Stop practicing" at the top to go back to your real records.</p>}
      <div className="rows">
        {last && <Row href={`/report/${last}`} title={`Print this ${period(state)}'s report`} detail="On paper, or saved as a PDF" goes />}
        {!state.practice && <Row href="/payments" title="See the payments" goes />}
      </div>
      <button className="primary" onClick={() => go('/')}>Done</button>
    </Screen>
  );
}
