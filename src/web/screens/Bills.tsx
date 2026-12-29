import { useState } from 'react';
import { activeDue, dayOf, daysInMonth, DEFAULT_LEAD_DAYS, formatMoney, isMonthly, isRepeating, isWeekly, owedFor, parseMoney } from '../../money/index.ts';
import type { NotPaying } from '../../money/index.ts';
import type { AppState, BillInput, BillRecord, Consequence, SavingsMove } from '../../server/store.ts';
import { downloadCsv } from '../csv.ts';
import { Icon } from '../icons.tsx';
import { backTo, takeDraft } from '../nav.ts';
import { asText, Check, Chip, EmptyState, Field, Form, MoneyField, Notice, partPaid, Row, Screen, Select, SessionOpenNote, showDate, TextArea, useApp, useSave } from '../ui.tsx';
import { PayCard } from './Cards.tsx';
import { PriceRise } from './Regular.tsx';
import { NotesRow } from './Notes.tsx';
import { MOVE_FIRST, MoveQuestion } from './Savings.tsx';

const FREQUENCIES: Array<[string, string]> = [
  ['w1', 'Every week'], ['w2', 'Every two weeks'], ['1', 'Every month'], ['2', 'Every 2 months'], ['3', 'Every 3 months'], ['6', 'Every 6 months'], ['12', 'Once a year'],
  ['custom', 'Every so many months'], ['once', 'One time only'], ['debt', 'A debt with no due date'],
];
export const often = (b: BillRecord) => b.everyWeeks !== null ? FREQUENCIES.find(([v]) => v === `w${b.everyWeeks}`)![1] : b.everyMonths === null
  ? (b.nextDue ? 'One time' : 'No due date')
  : FREQUENCIES.find(([v]) => v === String(b.everyMonths))?.[1] ?? `Every ${b.everyMonths} months`;

export const describeChoice = (c: NotPaying) =>
  `${c.mode === 'none' ? 'Not paying' : c.mode === 'part' ? `Paying ${formatMoney(c.partCents ?? 0)} of it` : `Paused until ${showDate(c.until!)}`}`
  + ` · ${c.decidedBy}, ${showDate(c.decidedOn)}${c.reason ? ` · ${c.reason}` : ''}`;

const FIRST = 'Must be paid first';

export function Bills() {
  const { state } = useApp();
  const current = state.bills.filter((b) => b.endDate === null);
  const quiet = current.filter((b) => b.notPaying && b.notPaying.mode !== 'part');
  const paying = current.filter((b) => !quiet.includes(b));
  const finished = paying.filter((b) => !isRepeating(b) && b.nextDue === null && b.balanceCents === null);
  const active = paying.filter((b) => !finished.includes(b));
  const quietCards = state.cards.filter((c) => c.endDate === null && c.notPaying && c.notPaying.mode !== 'part');
  const cards = state.cards.filter((c) => c.endDate === null && !quietCards.includes(c));
  const retired = state.bills.filter((b) => b.endDate !== null);
  const groups: Array<[string, BillRecord[]]> = [
    [FIRST, active.filter((b) => b.priority === 'survival')], ['Required', active.filter((b) => b.priority === 'required')],
    ['Flexible', active.filter((b) => b.priority === 'flexible')],
  ];
  return (
    <Screen title="Bills and debts" wide action={<a className="button primary compact" href="#/bills/new"><Icon name="plus" />Add a bill or debt</a>}>
      {current.length > 0 && <button className="compact" onClick={() => downloadCsv(`duewright-bills-${state.today}.csv`, [
        ['Name', 'How often', 'Usual amount', 'Next due', 'Still owed', 'Importance', 'Autopay', 'Saved so far', 'Website', 'Phone', 'Notes'],
        ...current.map((b) => [b.name, often(b), b.expectedCents / 100, b.nextDue, b.balanceCents === null ? null : b.balanceCents / 100, b.priority, b.autopay ? 'yes' : 'no',
          (state.funds.find((f) => f.billId === b.id)?.balanceCents ?? 0) / 100, b.website, b.phone, b.notes]),
      ])}>Save as a spreadsheet</button>}
      {current.map((b) => <PriceRise key={b.id} bill={b} />)}
      {state.bills.length === 0 && <EmptyState>No bills here yet. Start with the ones that keep the lights on.</EmptyState>}
      <div className="page-grid">
        <div className="stack">
          {groups.filter(([, bills]) => bills.length).map(([title, bills]) => (
            <section key={title} className="rows">
              <div className={title === FIRST ? 'group first' : 'group'}><Icon name={title === FIRST ? 'shield' : 'list'} size={1.625} /><h2>{title}</h2></div>
              {bills.map((b) => (
                <Row key={b.id} href={`/bills/${b.id}`} title={b.name}
                  detail={b.notPaying ? describeChoice(b.notPaying) : [often(b), b.nextDue && `next ${showDate(b.nextDue)}`, partPaid(b)].filter(Boolean).join(' · ')}
                  chips={!b.notPaying && (b.autopay || b.saveAhead) && <>{b.autopay && <Chip icon="repeat">autopay</Chip>}{b.saveAhead && <Chip icon="savings">saving ahead</Chip>}</>}
                  amount={formatMoney(b.nextDue ? (b.partPaidCents ? owedFor(b) : b.expectedCents) : b.balanceCents ?? b.expectedCents)} />
              ))}
            </section>
          ))}
        </div>
        <div className="stack">
          {cards.length > 0 && (
            <section>
              <h2>Credit cards</h2>
              {cards.map((c) => <PayCard key={c.id} card={c} />)}
            </section>
          )}
          {active.length > 0 && <a className="quiet" href="#/not-paying">Mark some as Not paying</a>}
          {quiet.length + quietCards.length > 0 && (
            <section>
              <h2>Not paying</h2>
              <div className="rows">
                {quiet.map((b) => <Row key={b.id} href={`/bills/${b.id}`} title={b.name} detail={describeChoice(b.notPaying!)} {...(b.balanceCents !== null && { amount: formatMoney(b.balanceCents) })} />)}
                {quietCards.map((c) => <Row key={c.id} href={`/cards/${c.id}`} title={c.name} detail={describeChoice(c.notPaying!)} amount={formatMoney(c.balanceCents)} />)}
              </div>
            </section>
          )}
          {finished.length + retired.length > 0 && (
            <details>
              <summary>Finished and retired ({finished.length + retired.length})</summary>
              <div className="rows">
                {finished.map((b) => <Row key={b.id} href={`/bills/${b.id}`} title={b.name} detail="Paid, one time" />)}
                {retired.map((b) => <Row key={b.id} href={`/bills/${b.id}`} title={b.name} detail={`Ended ${showDate(b.endDate!)}`} />)}
              </div>
            </details>
          )}
        </div>
      </div>
    </Screen>
  );
}

const defaultHeldIn = (state: AppState) => (state.accounts.find((a) => a.type === 'savings') ?? state.accounts.find((a) => a.type === 'vault'))?.id ?? '';

export function BillForm({ id }: { id: string | null }) {
  const { state } = useApp();
  const old = state.bills.find((b) => b.id === id);
  const { busy, error, setError, save } = useSave();
  const [draft] = useState(() => (id === null ? takeDraft() : null));
  const known = old?.everyMonths != null && FREQUENCIES.some(([v]) => v === String(old.everyMonths));
  const [f, setF] = useState(() => ({
    name: old?.name ?? draft?.name ?? '', category: old?.category ?? '', website: old?.website ?? '', phone: old?.phone ?? '', notes: old?.notes ?? '',
    autopay: old?.autopay ?? false, subscription: old?.subscription ?? false, priority: old?.priority ?? 'required',
    often: !old ? '1' : old.everyWeeks !== null ? `w${old.everyWeeks}` : old.everyMonths === null ? (old.balanceCents !== null && !old.nextDue ? 'debt' : 'once') : known ? String(old.everyMonths) : 'custom',
    every: String(old?.everyMonths ?? 4), nextDue: old?.nextDue ?? '', dueDay: old && !isWeekly(old) ? old.dueDay : 0,
    expected: asText(old?.expectedCents ?? draft?.cents ?? null), estimate: old?.amountIsEstimate ?? true, balance: asText(old?.balanceCents ?? null),
    paidFrom: old?.paidFrom ?? 'checking', saveAhead: old?.saveAhead ?? false,
    heldIn: state.accounts.find((a) => a.id === state.funds.find((x) => x.billId === id)?.accountId)?.id ?? defaultHeldIn(state),
    leadDays: old ? old.leadDays.join(', ') : null as string | null, consequence: old?.consequence ?? '',
  }));
  const set = <K extends keyof typeof f>(key: K) => (value: (typeof f)[K]) => setF((x) => ({ ...x, [key]: value }));
  const [move, setMove] = useState<SavingsMove | ''>('');
  const held = state.funds.find((x) => x.billId === id);
  if (id !== null && !old) return <Screen title="Bill not found" back="/bills"><p>It may have been removed.</p></Screen>;

  const isDebt = f.often === 'debt';
  const everyWeeks = f.often === 'w1' ? 1 : f.often === 'w2' ? 2 : null;
  const canSave = everyWeeks === null && !['1', 'debt'].includes(f.often);
  const repeats = !['once', 'debt'].includes(f.often);
  const leadText = f.leadDays ?? (everyWeeks ? DEFAULT_LEAD_DAYS.weekly : state.settings.leadDays[f.often === '1' ? 'monthly' : 'other']).join(', ');
  const lastDay = f.nextDue ? daysInMonth(Number(f.nextDue.slice(0, 4)), Number(f.nextDue.slice(5, 7))) : 31;
  const isMonthEnd = f.nextDue !== '' && dayOf(f.nextDue) === lastDay && lastDay < 31 && repeats && everyWeeks === null;
  const dueDay = isMonthEnd && f.dueDay >= lastDay ? f.dueDay : f.nextDue ? dayOf(f.nextDue) : 1;
  const weekly = everyWeeks && Math.round(((parseMoney(f.expected) ?? 0) * 52) / everyWeeks / 12);
  const holders = state.accounts.filter((a) => a.type !== 'checking');
  const asksMove = canSave && f.saveAhead && held !== undefined && held.balanceCents > 0 && f.heldIn !== held.accountId;

  function submit() {
    const expectedCents = f.expected.trim() === '' && isDebt ? 0 : parseMoney(f.expected);
    const balanceCents = f.balance.trim() === '' ? null : parseMoney(f.balance);
    if (!f.name.trim()) return setError('Enter who the bill is from.');
    if (expectedCents === null || expectedCents < 0) return setError('Enter the expected amount, like 45.00.');
    if (isDebt && (balanceCents === null || balanceCents < 0)) return setError('Enter the balance of this debt, like 450.00.');
    if (balanceCents === null && f.balance.trim()) return setError('The total owed is not a clear amount. Type it like 450.00.');
    if (!isDebt && !f.nextDue) return setError('Enter the next due date.');
    const everyMonths = f.often === 'once' || isDebt || everyWeeks ? null : Number(f.often === 'custom' ? f.every : f.often);
    if (everyMonths !== null && !(Number.isInteger(everyMonths) && everyMonths >= 1)) return setError('Enter how many months apart this bill comes.');
    const leadDays = leadText.split(/[\s,]+/).filter(Boolean).map(Number);
    if (leadDays.some((d) => !Number.isInteger(d) || d < 0)) return setError('Enter reminder days as numbers, like 60, 30, 7.');
    const site = f.website.trim();
    const saveAhead = canSave && f.saveAhead;
    if (asksMove && !move) return setError(MOVE_FIRST);
    const input: BillInput & { savingsMove?: SavingsMove } = {
      name: f.name, category: f.category.trim() || null, website: site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : null,
      phone: f.phone.trim() || null, notes: f.notes.trim() || null, autopay: f.autopay, priority: f.priority, everyMonths, everyWeeks,
      nextDue: isDebt ? null : f.nextDue, dueDay, expectedCents, amountIsEstimate: f.estimate, balanceCents,
      paidFrom: f.paidFrom, saveAhead, heldIn: saveAhead ? f.heldIn || null : null, leadDays: [...new Set(leadDays)],
      consequence: (f.consequence || null) as Consequence | null, subscription: repeats && f.subscription,
      ...(asksMove && move && { savingsMove: move }),
    };
    void save(id ? 'PUT' : 'POST', id ? `/api/bills/${id}` : '/api/bills', input, backTo('/bills'));
  }

  return (
    <Screen title={old?.name ?? 'Add a bill or debt'} back={backTo('/bills')}>
      {!old?.endDate && <SessionOpenNote kind="bill" isNew={!old} />}
      {old && !old.endDate && (old.balanceCents !== null || activeDue(old)) && <a className="button primary" href={`#/pay/bill/${old.id}`}>Pay or record a payment</a>}
      {old?.endDate && <Notice>This bill ended on {showDate(old.endDate)}. <a href={`#/bill-history/bill/${old.id}`}>See what was paid</a></Notice>}
      {old && !old.endDate && partPaid(old) && <Notice><strong>{partPaid(old)}.</strong> The other {formatMoney(owedFor(old))} is still owed.</Notice>}
      {old?.notPaying && (
        <Notice>
          <p>{describeChoice(old.notPaying)}</p>
          <button disabled={busy} onClick={() => void save('POST', '/api/resume', { billId: old.id })}>Switch it back on</button>
        </Notice>
      )}
      {old && <PriceRise bill={old} />}
      {old && <NotesRow kind="bill" id={old.id} />}
      <Form onSubmit={submit} busy={busy} error={error} action={old ? 'Save changes' : 'Save this bill'}>
        <Field label="Who is it from?" value={f.name} onValue={set('name')} />
        <Select label="How often does it come?" value={f.often} options={FREQUENCIES}
          // Reminders meant for a rare bill would never stop for a weekly one, and the other way round.
          onValue={(v) => setF((x) => ({ ...x, often: v, leadDays: v.startsWith('w') === x.often.startsWith('w') ? x.leadDays : null }))} />
        {everyWeeks && (
          <Notice>
            <p><strong>Groceries, gas or everyday spending?</strong> That is usually part of <a href="#/plans">Living money</a> already. Keep it in one place only, or it is counted twice. If you add it here, lower your living money{weekly ? ` by about ${formatMoney(weekly)} a month` : ''}.</p>
            <p>Each session keeps money for every date before the next one{isMonthly(state.settings.schedule) && `, so some months need ${everyWeeks === 1 ? 'five payments instead of four' : 'three payments instead of two'}`}.</p>
          </Notice>
        )}
        {f.often === 'custom' && <Field label="How many months apart?" inputMode="numeric" value={f.every} onValue={set('every')} />}
        {isDebt
          ? <MoneyField label="Balance owed" value={f.balance} onValue={set('balance')} />
          : <>
            <Field label="Next due date" type="date" hint="If paying early costs less, use the discount date and amount. Put the later amounts in the notes."
              value={f.nextDue} onValue={set('nextDue')} />
            {isMonthEnd && (
              <Select label="In longer months, which day is it due?" value={String(Math.max(dueDay, lastDay))} onValue={(v) => set('dueDay')(Number(v))}
                options={Array.from({ length: 32 - lastDay }, (_, i) => [String(lastDay + i), i + lastDay === 31 ? 'The last day of the month' : `The ${lastDay + i}th`])} />
            )}
            <MoneyField label="Expected amount" value={f.expected} onValue={set('expected')} />
            {old?.balanceCents != null && <MoneyField label="Total still owed" value={f.balance} onValue={set('balance')} />}
            <Check label="This is an estimate" hint="You always check the real amount before paying." checked={f.estimate} onValue={set('estimate')} />
          </>}
        <Select label="How important is it?" hint="Heat, water and power should be paid first." value={f.priority} onValue={(v) => set('priority')(v as typeof f.priority)} options={[
          ['survival', 'Must be paid first'], ['required', 'Required'], ['flexible', 'Flexible']]} />
        {repeats && <Check label="This is a subscription" hint="Like streaming, an app or a club. More, Subscriptions adds up what these cost." checked={f.subscription} onValue={set('subscription')} />}
        {canSave && (holders.length > 0
          ? <>
            <Check label="Save for it a little each month" checked={f.saveAhead} onValue={set('saveAhead')} />
            {f.saveAhead && <Select label="Where are the savings held?" value={f.heldIn} onValue={set('heldIn')} options={holders.map((a) => [a.id, a.name])} />}
            {asksMove && <MoveQuestion cents={held.balanceCents} from={held.accountId} to={f.heldIn} value={move} onValue={setMove} />}
          </>
          : <Notice>To save ahead for this bill, first <a href="#/accounts/new">add a savings account</a>.</Notice>)}
        <details open={Boolean(old)}>
          <summary>More details (optional)</summary>
          <Field label="Biller website" type="url" inputMode="url" hint="The page where you pay. Never put a login or password here." value={f.website} onValue={set('website')} />
          <Field label="Biller phone" type="tel" value={f.phone} onValue={set('phone')} />
          <Check label="It is on autopay" checked={f.autopay} onValue={set('autopay')} />
          <Select label="Paid from" value={f.paidFrom} onValue={(v) => set('paidFrom')(v as typeof f.paidFrom)} options={[
            ['checking', 'Checking'], ['savings', 'Big-bill savings'], ['other', 'Somewhere else (not budgeted)']]} />
          {!isDebt && <Field label="Remind this many days before" value={leadText} onValue={set('leadDays')} />}
          <Select label="If it is not paid, what could happen?" value={f.consequence} onValue={set('consequence')} options={[
            ['', 'Nothing serious'], ['shutoff', 'A utility could be shut off'], ['taxClaim', 'A tax claim on the home']]} />
          <Field label="Category" value={f.category} onValue={set('category')} />
          <TextArea label="Notes" hint="For what is always true of this bill. For calls and changes, add a dated note." value={f.notes} onValue={set('notes')} />
        </details>
      </Form>
      {old && old.balanceCents !== null && (
        <section>
          <h2>Letters and offers</h2>
          <ul>{state.debtItems.filter((d) => d.billId === old.id).map((d) => <li key={d.id}>{d.done && '✓ '}{d.title}, {showDate(d.deadline)}{d.notes && `. ${d.notes}`}</li>)}</ul>
          <a className="button" href={`#/debt-item/${old.id}`}>Add something new</a>
        </section>
      )}
      {old && old.endDate === null && (
        <div className="stack">
          {!old.notPaying && <a className="button" href={`#/not-paying/${old.id}`}>Mark as Not paying</a>}
          <a className="button" href={`#/bill-history/bill/${old.id}`}>What was paid each month</a>
          <a className="button" href={`#/bills/${old.id}/retire`}>Retire this bill</a>
        </div>
      )}
    </Screen>
  );
}

export function RetireBill({ id }: { id: string }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [endDate, setEndDate] = useState(state.today);
  const [move, setMove] = useState<SavingsMove | ''>('');
  const bill = state.bills.find((b) => b.id === id);
  const fund = state.funds.find((f) => f.billId === id);
  const others = state.funds.filter((f) => f.id !== fund?.id && !state.bills.some((b) => b.id === f.billId && b.endDate));
  const [target, setTarget] = useState(others.find((f) => f.kind === 'emergency')?.id ?? others[0]?.id ?? '');
  if (!bill) return <Screen title="Bill not found" back="/bills"><p>It may have been removed.</p></Screen>;
  const saved = fund?.balanceCents ?? 0;
  const goesTo = others.find((f) => f.id === target);
  const asksMove = saved > 0 && fund !== undefined && goesTo !== undefined && goesTo.accountId !== fund.accountId;
  return (
    <Screen title={`Retire ${bill.name}?`} back={`/bills/${id}`}>
      <p>Use this when a bill has ended for good. Its history is kept, and it stops appearing after its last day.</p>
      <p>If you still owe it but have decided not to pay, use <a href={`#/not-paying/${id}`}>Not paying</a> instead.</p>
      <Form busy={busy} error={error} action="Retire this bill" onSubmit={() => {
        if (saved > 0 && !target) return setError('Add another savings item first, so the saved money has somewhere to go.');
        if (asksMove && !move) return setError(MOVE_FIRST);
        void save('POST', `/api/bills/${id}/retire`, { endDate, moveSavingsTo: saved > 0 ? target : null, ...(asksMove && { savingsMove: move }) }, '/bills');
      }}>
        <Field label="Last day of this bill" type="date" value={endDate} onValue={setEndDate} />
        {saved > 0 && <Select label={`${formatMoney(saved)} is saved for it. Where should that go?`} value={target} onValue={setTarget} options={others.map((f) => [f.id, f.label])} />}
        {asksMove && <MoveQuestion cents={saved} from={fund.accountId} to={goesTo.accountId} value={move} onValue={setMove} />}
      </Form>
    </Screen>
  );
}

const CONSEQUENCES: Record<Consequence, string> = {
  shutoff: 'This service could be shut off if it is not paid.',
  taxClaim: 'Unpaid property tax can lead to a claim on the home.',
};

export function NotPayingForm({ preselected }: { preselected: string | null }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [chosen, setChosen] = useState<string[]>(preselected ? [preselected] : []);
  const [mode, setMode] = useState<NotPaying['mode']>('none');
  const [part, setPart] = useState('');
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [review, setReview] = useState('');
  const bills = state.bills.filter((b) => b.endDate === null && !b.notPaying && (b.nextDue !== null || b.balanceCents !== null));
  const cards = state.cards.filter((c) => c.endDate === null && !c.notPaying);
  const warnings = [...new Set(bills.filter((b) => chosen.includes(b.id) && b.consequence).map((b) => `${b.name}: ${CONSEQUENCES[b.consequence!]}`))];
  const toggle = (id: string) => (on: boolean) => setChosen((c) => (on ? [...c, id] : c.filter((x) => x !== id)));
  return (
    <Screen title="Not paying" back={backTo('/bills')}>
      <p>These leave your totals, reminders and overdue list, and stay in a quiet list. You can switch them back on at any time.</p>
      <Form busy={busy} error={error} action="Save this choice" onSubmit={() => {
        const partCents = parseMoney(part);
        if (!chosen.length) return setError('Choose at least one bill or card.');
        if (mode === 'part' && (partCents === null || partCents < 0)) return setError('Enter the amount you will pay, like 25.00.');
        if (mode === 'paused' && !until) return setError('Enter the date the pause ends.');
        void save('POST', '/api/not-paying', {
          billIds: chosen.filter((id) => bills.some((b) => b.id === id)), cardIds: chosen.filter((id) => cards.some((c) => c.id === id)),
          choice: { mode, ...(mode === 'part' && { partCents }), ...(mode === 'paused' && { until }), ...(reason.trim() && { reason: reason.trim() }), ...(review && { reviewDate: review }) },
        }, backTo('/bills'));
      }}>
        <fieldset>
          <legend>Which ones?</legend>
          {[...bills, ...cards].map((x) => <Check key={x.id} label={x.name} checked={chosen.includes(x.id)} onValue={toggle(x.id)} />)}
        </fieldset>
        <Select label="What have you decided?" value={mode} onValue={(v) => setMode(v as NotPaying['mode'])} options={[
          ['none', 'Not paying it at all'], ['part', 'Paying only part'], ['paused', 'Paused until a date']]} />
        {mode === 'part' && <MoneyField label="How much will you pay each time?" value={part} onValue={setPart} />}
        {mode === 'paused' && <Field label="Paused until" type="date" value={until} onValue={setUntil} />}
        <Field label="Reason (optional)" value={reason} onValue={setReason} />
        <Field label="Review date (optional)" type="date" value={review} onValue={setReview} />
        {warnings.length > 0 && <Notice>{warnings.map((w) => <p key={w}>{w}</p>)}</Notice>}
      </Form>
    </Screen>
  );
}
