import { useEffect } from 'react';
import { activeCardDue, activeDue, amountDue, cardMinimum, addDays, duesUntil, formatMoney, isPausedOn, isWeekly, owedFor, sum } from '../../money/index.ts';
import type { Reminder } from '../../money/index.ts';
import { comeBackTo } from '../nav.ts';
import { Icon } from '../icons.tsx';
import { count, EmptyState, Goal, minimumPaid, Notice, partPaid, Row, showSession, useApp } from '../ui.tsx';
import { CardRow } from './Cards.tsx';
import { RefillRow } from './Refill.tsx';
import { describeReminder } from './Reminders.tsx';
import { showTime } from './Settings.tsx';

const SHOWN = 4;

function Attention({ reminder: r }: { reminder: Reminder }) {
  const late = r.kind === 'overdue' || r.daysLeft < 0;
  return (
    <a className="row" href="#/reminders">
      <span className={late ? 'dot late' : 'dot'}><Icon name={late ? 'warning' : 'bell'} /></span>
      <span className="row-main"><span className="row-top"><strong>{r.label}</strong></span><small>{describeReminder(r)}</small></span>
    </a>
  );
}

export function Home() {
  const { state } = useApp();
  const { settings, today, session, reminders } = state;
  useEffect(() => comeBackTo(null), []);
  const shown = reminders.filter((r) => r.kind !== 'billDay');
  const cards = state.cards.filter((c) => c.endDate === null);
  const coming = [
    // Every date of a weekly bill is listed, or the total would be too low.
    ...state.bills.flatMap((b) => (isWeekly(b) ? duesUntil(b, addDays(today, 30)) : [activeDue(b)]).map((due) => {
      const isNext = due === activeDue(b);
      return { item: b, due, href: `/bills/${b.id}`, cents: isNext ? owedFor(b) : amountDue(b), partPaid: isNext && partPaid(b), autopay: b.autopay };
    })),
    ...cards.map((c) => ({ item: c, due: activeCardDue(c), href: `/cards/${c.id}`, cents: cardMinimum(c), partPaid: minimumPaid(c), autopay: false })),
  ]
    .flatMap((x) => (x.due && x.due >= today && x.due <= addDays(today, 30) && !isPausedOn(x.item.notPaying, today) ? [{ ...x, due: x.due }] : []))
    .sort((a, b) => (a.due < b.due ? -1 : 1));
  const risen = state.bills.filter((b) => state.prices.some((p) => p.billId === b.id && p.rise));
  const hasOverdue = reminders.some((r) => r.kind === 'overdue');
  const goals = state.funds.flatMap((f) => {
    const bill = state.bills.find((b) => b.id === f.billId);
    const goal = bill ? bill.expectedCents : f.targetCents;
    return goal !== null && goal > 0 && !bill?.endDate ? [{ f, goal }] : [];
  });
  return (
    <div className="stack wide">
      <div className="hero">
        <h1>Hello, {state.me.name}</h1>
        {state.bills.length > 0 && (
          <div className="panel">
            {!session && <p>It asks one thing at a time and saves as you go. You can stop whenever you like and carry on later.</p>}
            <a className="button" href="#/session">{session ? `Carry on with ${showSession(session.month)}` : `Start the ${showSession(state.nextSession)} session`}</a>
          </div>
        )}
      </div>
      {!settings.setupDone && !settings.sampleData && !state.practice && <Notice><a href="#/setup">Finish setting up</a></Notice>}
      {settings.setupDone && !settings.billDaySet && !settings.sampleData && <Notice>First, <a href="#/settings">set your bill day</a>, so savings are worked out correctly.</Notice>}
      {state.backupLate && state.bills.length > 0 && !state.practice && (
        <div className="problem"><strong>Backups have stopped.</strong> {state.lastBackup ? `The last good one was made ${showTime(state.lastBackup)}.` : 'There is no good backup yet.'}{' '}
          <a href="#/backup">Make one now</a>, then tell whoever looks after the server.</div>
      )}
      {state.email?.problem && (
        <div className="problem"><strong>Reminder emails are not reaching everyone.</strong> {state.email.problem}{' '}<a href="#/email">Check the email settings</a></div>
      )}
      {state.bills.length === 0 && <EmptyState>No bills yet. <a href="#/bills/new">Add one</a>, <a href="#/import-bills">use a spreadsheet</a>, or <a href="#/import">bring them in from the old app</a>.</EmptyState>}
      <div className="page-grid">
        <div className="stack">
          {state.bills.length > 0 && <a className="button" href="#/one-off">Something came up</a>}
          {shown.length > 0 && (
            <section>
              <h2>Needs attention</h2>
              <div className="rows">{shown.slice(0, SHOWN).map((r) => <Attention key={`${r.kind}${r.refId}${r.date}`} reminder={r} />)}</div>
              {shown.length > SHOWN && <a className="quiet" href="#/reminders">See all {shown.length}</a>}
              {hasOverdue && <p>Were some paid without the app? <a href="#/catch-up">Catch up</a></p>}
            </section>
          )}
          {risen.length > 0 && <div className="rows"><Row href={risen.length === 1 ? `/bills/${risen[0]!.id}` : '/bills'} icon="warning" title={risen.length === 1 ? `${risen[0]!.name} has gone up` : `${risen.length} bills have gone up`} detail="See by how much" goes /></div>}
          {state.followUps.length > 0 && <div className="rows"><Row href="/reminders" icon="list" title={count(state.followUps.length, 'thing') + ' to look into'} detail={state.followUps[0]!.note} goes /></div>}
          {coming.length > 0 && (
            <section>
              <h2>Due in the next 30 days ({coming.length})</h2>
              <div className="rows">
                {coming.map((x) => <Row key={`${x.item.id}${x.due}`} href={x.href} date={x.due} title={x.item.name} amount={formatMoney(x.cents)} detail={[x.partPaid, x.autopay && 'autopay'].filter(Boolean).join(' · ')} />)}
                <p className="row total"><span>Total</span><span className="amount">{formatMoney(sum(coming.map((x) => x.cents)))}</span></p>
              </div>
              <p className="hint">Amounts are estimates until you check the biller. Cards show the minimum.</p>
            </section>
          )}
        </div>
        <div className="stack">
          {state.heldCents > 0 && !session && <Notice><strong>{formatMoney(state.heldCents)} in checking is kept for later paydays.</strong> The paychecks before them may not cover their bills.</Notice>}
          <RefillRow />
          {goals.length > 0 && (
            <section>
              <h2>Savings and accounts</h2>
              <a className="card" href="#/savings">
                {goals.map(({ f, goal }) => <Goal key={f.id} title={f.label} amount={formatMoney(f.balanceCents)} detail={`goal ${formatMoney(goal)}`} bar={{ part: f.balanceCents, whole: goal }} />)}
              </a>
            </section>
          )}
          {cards.length > 0 && (
            <section>
              <h2>Credit cards</h2>
              <div className="rows">
                {cards.map((c) => <CardRow key={c.id} card={c} />)}
                {cards.some((c) => c.balanceCents > 0) && <Row href="/payoff" title="Pay off my cards" detail="When you will be done, and how to get there sooner" goes />}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
