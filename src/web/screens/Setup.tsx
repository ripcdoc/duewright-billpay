import { useEffect, useState } from 'react';
import { activeDue, addDays, describePaydays, formatMoney, isPausedOn, owedFor } from '../../money/index.ts';
import { branding } from '../branding.ts';
import { comeBackTo } from '../nav.ts';
import { Field, Form, Notice, Problem, Row, Screen, showDate, useApp, useSave } from '../ui.tsx';

const sentence = (text: string) => text[0]!.toUpperCase() + text.slice(1);

export function Setup() {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  useEffect(() => comeBackTo('/setup'), []);
  const { settings } = state;
  const nothingYet = state.accounts.length + state.bills.length + state.cards.length === 0;
  const mark = (done: boolean, text: string) => (done ? `✓ ${text}` : text);
  const canSignIn = state.people.filter((p) => p.canSignIn).length;
  const livingCents = state.plans.find((p) => p.id === 'normal')?.settings.livingCents ?? 0;
  return (
    <Screen title={nothingYet ? 'Welcome' : 'Set up'}>
      {nothingYet && (
        <div className="card welcome">
          <img src={branding.mascot.image} width="636" height="825" alt={branding.mascot.alt} />
          <p><strong>I'm Dewey Hoot.</strong> Let's get your bills in order. Do these in any order, skip what you like, and come back later.</p>
        </div>
      )}
      <nav className="rows" aria-label="Setup steps">
        <Row href="/settings" title="Paydays and time zone" detail={mark(settings.billDaySet, settings.billDaySet ? sentence(describePaydays(settings.schedule)) : 'When the money usually arrives')} />
        <Row href="/settings" title="The other person" detail={mark(canSignIn > 1, canSignIn > 1 ? `${canSignIn} people can sign in` : 'Give them their own sign-in')} />
        <Row href={state.accounts.length ? '/savings' : '/accounts/new'} title="Savings and accounts" detail={mark(state.accounts.length > 0, state.accounts.length ? `${state.accounts.length} added` : 'Where money for big bills is held')} />
        <Row href="/bills/new" title="Bills and debts" detail={mark(state.bills.length > 0, state.bills.length ? `${state.bills.length} added. Add another` : 'Add them one at a time')} />
        <Row href="/cards/new" title="Credit cards" detail={mark(state.cards.length > 0, state.cards.length ? `${state.cards.length} added. Add another` : 'Balance, minimum and APR')} />
        <Row href="/plans/normal" title="Living money" detail={mark(livingCents > 0, livingCents > 0 ? `${formatMoney(livingCents)} kept back each month` : 'Kept back for groceries, gas and everyday spending')} />
        <Row href="/reminder-days" title="Reminders" detail="How early to remind you" />
        <Row href="/import-bills" title="Add bills from a spreadsheet" detail="All at once, instead of one at a time" />
        {!settings.legacyImported && <Row href="/import" title="Import from the old app" detail="Instead of typing bills in" />}
      </nav>
      <Problem text={error} />
      <button className="primary" disabled={busy} onClick={() => void save('POST', '/api/setup-done', undefined, '/')}>{nothingYet ? 'Skip for now' : "That's enough for now"}</button>
      {nothingYet && <button disabled={busy} onClick={() => void save('POST', '/api/sample', undefined, '/')}>Look around with sample data</button>}
      {nothingYet && <p className="hint">Sample data is invented, clearly marked, and removed in one step.</p>}
    </Screen>
  );
}

export function ReminderDays() {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [monthly, setMonthly] = useState(state.settings.leadDays.monthly.join(', '));
  const [other, setOther] = useState(state.settings.leadDays.other.join(', '));
  const read = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean).map(Number))];
  return (
    <Screen title="How early to remind you" back="/setup">
      <Form busy={busy} error={error} action="Save" onSubmit={() => {
        const days = { monthly: read(monthly), other: read(other) };
        if ([...days.monthly, ...days.other].some((d) => !Number.isInteger(d) || d < 0 || d > 365)) return setError('Enter days as numbers, like 60, 30, 7.');
        void save('PUT', '/api/settings/reminders', days, '/setup');
      }}>
        <Field label="Days before a monthly bill" value={monthly} onValue={setMonthly} />
        <Field label="Days before any other bill" value={other} onValue={setOther} />
      </Form>
      <p className="hint">Used for bills you add from now on. A bill that comes every week or two reminds you the day before. Each bill can have its own.</p>
    </Screen>
  );
}

const SOON_DAYS = 30;
/** After a gap, or on the first run: say what was paid outside the app. No past months need rebuilding. */
export function CatchUp() {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  const [owed, setOwed] = useState<string[]>([]);
  const due = state.bills.flatMap((b) => {
    const next = activeDue(b);
    return next && !isPausedOn(b.notPaying, state.today) && next <= addDays(state.today, SOON_DAYS) ? [{ b, next }] : [];
  }).sort((a, b) => (a.next < b.next ? -1 : 1));
  const late = due.filter((d) => d.next <= state.today && !owed.includes(d.b.id));
  const soon = due.filter((d) => d.next > state.today);
  const paid = (id: string, upTo: string) => void save('POST', `/api/bills/${id}/already-paid`, { upTo });
  return (
    <Screen title="Catch up" back="/">
      <p>Tell Duewright what was paid without it. You don't need to enter old months.</p>
      <Problem text={error} />
      {late.map(({ b, next }) => (
        <section key={b.id} className="card">
          <h2>{b.name}</h2>
          <p>Due {showDate(next)}, about {formatMoney(owedFor(b))}</p>
          <button className="primary" disabled={busy} onClick={() => paid(b.id, state.today)}>It's paid up to today</button>
          <button disabled={busy} onClick={() => setOwed((o) => [...o, b.id])}>It's still owed</button>
        </section>
      ))}
      {late.length === 0 && <p className="good"><strong>✓ Nothing older needs an answer.</strong></p>}
      {soon.length > 0 && (
        <details>
          <summary>Already paid one that is coming up?</summary>
          {soon.map(({ b, next }) => (
            <section key={b.id}>
              <p><strong>{b.name}</strong>, due {showDate(next)}</p>
              <button disabled={busy} onClick={() => paid(b.id, next)}>Already paid</button>
            </section>
          ))}
        </details>
      )}
      <Notice>If a payment came out of savings, <a href="#/savings">enter that account's real balance</a> too.</Notice>
      <a className="button" href={state.session ? '#/session' : '#/'}>Done</a>
    </Screen>
  );
}

