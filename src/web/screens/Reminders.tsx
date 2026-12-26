import { useEffect, useState } from 'react';
import { addDays, dayOf, formatMoney, parseMoney } from '../../money/index.ts';
import type { Reminder } from '../../money/index.ts';
import { api } from '../api.ts';
import { backTo } from '../nav.ts';
import { asText, Check, Field, Form, MoneyField, Notice, Problem, Row, Screen, Select, showDate, showMonth, TextArea, useApp, useSave } from '../ui.tsx';

export const describeReminder = (r: Reminder) => r.kind === 'checkup' || r.kind === 'review' ? 'Waiting for you'
  : r.daysLeft < 0 ? `${r.kind === 'overdue' || r.kind === 'cardDue' ? 'Overdue' : 'Was due'} since ${showDate(r.date)}`
    : r.daysLeft === 0 ? 'Today' : r.daysLeft === 1 ? 'Tomorrow' : `${showDate(r.date)}, in ${r.daysLeft} days`;

const SNOOZE_DAYS = 3;
const FOR_GOOD = '9999-12-31';

export function Reminders() {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  const snooze = (r: Reminder, until: string) => void save('POST', '/api/snooze', { kind: r.kind, refId: r.refId, date: r.date, until });
  return (
    <Screen title="Reminders">
      <Problem text={error} />
      {state.reminders.length === 0 && <p>✓ Nothing needs you right now.</p>}
      {state.reminders.map((r) => (
        <section className="card" key={`${r.kind}${r.refId}${r.date}`}>
          <h2>{r.label}</h2>
          <p>{describeReminder(r)}</p>
          {(r.kind === 'overdue' || r.kind === 'due') && <a className="button primary" href={`#/pay/bill/${r.refId}`}>Pay it</a>}
          {r.kind === 'overdue' && <a className="button" href="#/catch-up">It was already paid</a>}
          {r.kind === 'cardDue' && <a className="button primary" href={`#/pay/card/${r.refId}`}>Pay it</a>}
          {r.kind === 'cardDue' && <button disabled={busy} onClick={() => void save('POST', `/api/cards/${r.refId}/already-paid`, undefined)}>It was already paid</button>}
          {r.kind === 'billDay' && <a className="button primary" href="#/session">Start the bill session</a>}
          {r.kind === 'debtItem' && <button className="primary" disabled={busy} onClick={() => void save('POST', `/api/debt-items/${r.refId}/done`, undefined)}>Done</button>}
          {r.kind === 'task' && <><p className="notes">{state.tasks.find((t) => t.id === r.refId)?.notes}</p><button className="primary" disabled={busy} onClick={() => void save('POST', `/api/tasks/${r.refId}/done`, undefined)}>Done</button></>}
          {r.kind === 'checkup' && <>
            <p>Look at the account's balance and recent activity. If the numbers look right and no investment change is planned, that is the whole checkup.</p>
            <button className="primary" disabled={busy} onClick={() => void save('POST', `/api/accounts/${r.refId}/events`, { kind: 'checkup' })}>Checked</button>
          </>}
          {r.kind === 'review' && <button className="primary" disabled={busy} onClick={() => snooze(r, FOR_GOOD)}>Keep it as it is</button>}
          {r.kind === 'review' && <a className="button" href={`#/${state.bills.some((b) => b.id === r.refId) ? 'bills' : 'cards'}/${r.refId}`}>Look at it</a>}
          <button disabled={busy} onClick={() => snooze(r, addDays(state.today, SNOOZE_DAYS))}>Remind me in {SNOOZE_DAYS} days</button>
        </section>
      ))}
      <section>
        <h2>Yearly jobs</h2>
        <p className="hint">Things that are not bills, such as an application to send in.</p>
        <div className="rows">{state.tasks.map((t) => <Row key={t.id} href={`/tasks/${t.id}`} title={t.name} detail={t.nextDue ? `Next ${showDate(t.nextDue)}` : 'Finished'} />)}</div>
        <a className="button" href="#/tasks/new">Add a yearly job</a>
      </section>
    </Screen>
  );
}

export function TaskForm({ id }: { id: string | null }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const old = state.tasks.find((t) => t.id === id);
  const [name, setName] = useState(old?.name ?? '');
  const [nextDue, setNextDue] = useState(old?.nextDue ?? '');
  const [often, setOften] = useState(old ? String(old.everyMonths ?? 'once') : '12');
  const [lead, setLead] = useState(String(old?.leadDays ?? 14));
  const [notes, setNotes] = useState(old?.notes ?? '');
  return (
    <Screen title={old?.name ?? 'Add a yearly job'} back="/reminders">
      <Form busy={busy} error={error} action="Save" onSubmit={() => {
        const leadDays = Number(lead);
        if (!name.trim()) return setError('Enter what needs doing.');
        if (!nextDue) return setError('Enter the next date.');
        if (!Number.isInteger(leadDays) || leadDays < 0 || leadDays > 365) return setError('Enter the reminder days as a number, like 14.');
        void save(old ? 'PUT' : 'POST', old ? `/api/tasks/${old.id}` : '/api/tasks',
          { name, notes: notes.trim() || null, nextDue, dueDay: dayOf(nextDue), everyMonths: often === 'once' ? null : Number(often), leadDays }, '/reminders');
      }}>
        <Field label="What needs doing?" value={name} onValue={setName} />
        <Field label="Next date" type="date" value={nextDue} onValue={setNextDue} />
        <Select label="How often?" value={often} onValue={setOften} options={[['12', 'Every year'], ['6', 'Twice a year'], ['24', 'Every 2 years'], ['36', 'Every 3 years'], ['once', 'One time only']]} />
        <Field label="Remind this many days before" inputMode="numeric" value={lead} onValue={setLead} />
        <TextArea label="Notes" value={notes} onValue={setNotes} />
      </Form>
      {old && <button disabled={busy} onClick={() => void save('POST', `/api/tasks/${old.id}/retire`, undefined, '/reminders')}>Stop reminding me about this</button>}
    </Screen>
  );
}

export function DebtItemForm({ billId }: { billId: string }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [title, setTitle] = useState('');
  const [deadline, setDeadline] = useState('');
  const [notes, setNotes] = useState('');
  return (
    <Screen title={`Something new on ${state.bills.find((b) => b.id === billId)?.name ?? 'this debt'}`} back={`/bills/${billId}`}>
      <p>Such as court papers or a settlement offer. Only this item will remind you. The debt itself stays quiet.</p>
      <Form busy={busy} error={error} action="Save" onSubmit={() => {
        if (!title.trim()) return setError('Enter what it is.');
        if (!deadline) return setError('Enter its deadline.');
        void save('POST', '/api/debt-items', { billId, title, deadline, notes: notes.trim() || null }, `/bills/${billId}`);
      }}>
        <Field label="What is it?" value={title} onValue={setTitle} />
        <Field label="Deadline" type="date" value={deadline} onValue={setDeadline} />
        <TextArea label="Notes" value={notes} onValue={setNotes} />
      </Form>
    </Screen>
  );
}

/** Moves savings from one purpose to another, such as emergency money for a bill that is due soon. */
export function MoveSavings({ from, to }: { from: string; to: string }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [amount, setAmount] = useState('');
  const [a, b] = [state.funds.find((f) => f.id === from), state.funds.find((f) => f.id === to)];
  if (!a || !b) return <Screen title="Not found" back="/savings"><p>It may have been removed.</p></Screen>;
  const account = (id: string) => state.accounts.find((x) => x.id === id)?.name;
  const missing = Math.max(0, (state.bills.find((x) => x.id === b.billId)?.expectedCents ?? 0) - b.balanceCents);
  return (
    <Screen title={`From ${a.label} to ${b.label}`} back={backTo('/savings')}>
      <p>{a.label} has {formatMoney(a.balanceCents)}.{missing > 0 && ` ${b.label} still needs ${formatMoney(missing)}.`}</p>
      <Form busy={busy} error={error} action="Move it" onSubmit={() => {
        const cents = parseMoney(amount);
        if (!cents || cents < 0) return setError('Enter an amount, like 50.00.');
        void save('POST', '/api/funds/move', { from, to, cents }, backTo('/savings'));
      }}>
        <MoneyField label="How much?" value={amount} onValue={setAmount} placeholder={asText(Math.min(missing, a.balanceCents))} />
        {a.accountId !== b.accountId && <Notice>You will also need to move the money from {account(a.accountId)} to {account(b.accountId)} yourself.</Notice>}
      </Form>
    </Screen>
  );
}

type Paid = { id: string; label: string; amountCents: number; paidOn: string; paidBy: string; confirmation: string | null; note: string | null; cleared: number; month: string | null };
export function Payments() {
  const { state } = useApp();
  const { run, error, busy, save } = useSave();
  const [rows, setRows] = useState<Paid[] | null>(null);
  const load = () => run(async () => setRows(await api<Paid[]>('GET', '/api/payments')));
  // Loads once, when the screen opens.
  useEffect(() => { void load(); }, []);
  const monthOfRow = (p: Paid) => p.month ?? p.paidOn.slice(0, 7);
  const totals = new Map<string, number>();
  for (const p of rows ?? []) totals.set(monthOfRow(p), (totals.get(monthOfRow(p)) ?? 0) + p.amountCents);
  const compare = (month: string, back: number, name: string) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const then = totals.get(new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7));
    const diff = then === undefined ? null : totals.get(month)! - then;
    return diff === null ? null : diff === 0 ? `Same as ${name}` : `${formatMoney(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${name}`;
  };
  return (
    <Screen title="Payments">
      <Problem text={error} />
      {rows?.length === 0 && <p>No payments recorded yet.</p>}
      {[...totals].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([month, total], i) => (
        <details key={month} open={i === 0}>
          <summary>{showMonth(month)}: {formatMoney(total)}</summary>
          <p className="hint">{[compare(month, 1, 'the month before'), compare(month, 12, 'a year earlier')].filter(Boolean).join(' · ')}</p>
          {state.completedMonths.includes(month) && <a className="button compact" href={`#/report/${month}`}>Report to print</a>}
          {rows!.filter((p) => monthOfRow(p) === month).map((p) => (
            <div key={p.id} className="payment">
              <p className="row-top"><strong>{p.label}</strong> <span className="amount">{formatMoney(p.amountCents)}</span></p>
              <small>{showDate(p.paidOn)} · {p.paidBy}{p.confirmation && ` · confirmation ${p.confirmation}`}{p.note && ` · not the usual amount: ${p.note}`}</small>
              <Check label="It has left the account" checked={p.cleared === 1} onValue={(cleared) => {
                if (busy) return;
                void save('POST', '/api/payments/cleared', { ids: [p.id], cleared }, () => setRows((r) => r!.map((x) => (x.id === p.id ? { ...x, cleared: Number(cleared) } : x))));
              }} />
            </div>
          ))}
        </details>
      ))}
    </Screen>
  );
}
