import { useState } from 'react';
import { addDays, dayOf, formatMoney, owedFor, parseMoney } from '../../money/index.ts';
import type { Reminder } from '../../money/index.ts';
import { backTo } from '../nav.ts';
import { asText, Field, Form, MoneyField, Notice, Problem, Row, Screen, Select, showDate, TextArea, useApp, useSave } from '../ui.tsx';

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
          {(r.kind === 'due' || r.kind === 'overdue' || r.kind === 'cardDue') && <AnotherDay onChoose={(until) => snooze(r, until)} />}
        </section>
      ))}
      <section>
        <h2>Yearly jobs</h2>
        <p className="hint">Things that are not bills, such as an application to send in.</p>
        <div className="rows">{state.tasks.map((t) => <Row key={t.id} href={`/tasks/${t.id}`} title={t.name} detail={t.nextDue ? `Next ${showDate(t.nextDue)}` : 'Finished'} />)}</div>
        <a className="button" href="#/tasks/new">Add a yearly job</a>
      </section>
      <section>
        <h2>Things to look into</h2>
        <FollowUps />
      </section>
    </Screen>
  );
}

/** Puts a reminder off to a chosen day, such as when a company cannot take payments. */
function AnotherDay({ onChoose }: { onChoose: (until: string) => void }) {
  const { state } = useApp();
  const { busy } = useSave();
  const [error, setError] = useState('');
  const [day, setDay] = useState('');
  return (
    <details>
      <summary>Remind me on another day</summary>
      <Form busy={busy} error={error} action="Remind me then" onSubmit={() => (day > state.today ? onChoose(day) : setError('Choose a later day.'))}>
        <Field label="Remind me again on" hint="It stays owed, and the due date stays the same." type="date" min={addDays(state.today, 1)} value={day} onValue={setDay} />
      </Form>
    </details>
  );
}

/** Letters or bills nobody is sure about, kept until someone deals with them. */
export function FollowUps() {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [note, setNote] = useState('');
  return (
    <>
      {state.followUps.map((f) => (
        <div className="card" key={f.id}>
          <p className="notes"><strong>{f.note}</strong></p>
          <small>{f.addedBy}, {showDate(f.addedOn)}</small>
          <button disabled={busy} onClick={() => void save('POST', `/api/follow-ups/${f.id}/done`, undefined)}>Done</button>
        </div>
      ))}
      <Form busy={busy} error={error} action="Set it aside" onSubmit={() => {
        if (!note.trim()) return setError('Enter who it is from and what it says.');
        void save('POST', '/api/follow-ups', { note }, () => setNote(''));
      }}>
        <Field label="A letter or bill you are not sure about" hint="Who is it from, and what does it say?" maxLength={500} value={note} onValue={setNote} />
      </Form>
    </>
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
  const goal = state.bills.find((x) => x.id === b.billId);
  const missing = Math.max(0, (goal ? owedFor(goal) : 0) - b.balanceCents);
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
