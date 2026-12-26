import { useState } from 'react';
import { formatMoney, parseMoney, payoff, payoffCards, sum, monthOf } from '../../money/index.ts';
import type { CardOrder, Payoff } from '../../money/index.ts';
import { asText, Bar, count, EmptyState, MoneyField, Notice, Problem, Row, Screen, showDate, showMonth, useApp, useSave } from '../ui.tsx';
import { CardSwitch, startingExtra } from './Cards.tsx';

/** Estimates are shown in whole dollars, so they do not look exact. */
const dollars = (cents: number) => Math.round(cents / 100) * 100;
const about = (cents: number) => `about ${formatMoney(dollars(cents)).slice(0, -3)}`;
const howLong = (months: number) => [Math.floor(months / 12) > 0 && count(Math.floor(months / 12), 'year'), months % 12 > 0 && count(months % 12, 'month')].filter(Boolean).join(' ');
const names = (cards: Array<{ name: string }>) => new Intl.ListFormat('en-US').format(cards.map((c) => c.name));
const outcome = (p: Payoff) => (p.paidOffIn ? `Done in ${showMonth(p.paidOffIn)}, with ${about(p.interestCents)} in interest.` : 'Not paid off within 50 years at this amount.');
const ORDERS: Array<[CardOrder, string, string]> = [
  ['apr', 'Highest APR first', 'Costs the least in interest.'], ['smallest', 'Smallest balance first', 'Finishes a card sooner, which can help you keep going.'],
];

export function PayoffScreen() {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  const { cardOrder, cardDebtStart: start } = state.settings;
  const [order, setOrder] = useState<CardOrder>(cardOrder);
  const [extra, setExtra] = useState(() => asText(startingExtra(state) || null));
  const cards = state.cards.filter((c) => c.endDate === null);
  const owed = sum(cards.map((c) => c.balanceCents));
  const { counted, noApr, stopped, growing } = payoffCards(cards, state.today);
  if (owed === 0) {
    return (
      <Screen title="Pay off my cards">
        <CardSwitch at="payoff" />
        <EmptyState>{cards.length === 0 ? <>No cards here yet. <a href="#/cards/new">Add one</a>.</> : <>Your cards show $0.00 owed. If that is not right, <a href="#/cards">enter their balances</a>.</>}</EmptyState>
      </Screen>
    );
  }
  const extraCents = extra.trim() === '' ? 0 : parseMoney(extra);
  const clear = extraCents !== null && extraCents >= 0;
  const work = (cents: number, by: CardOrder) => payoff(counted, cents, by, monthOf(state.nextSession));
  const results = clear && counted.length > 0 ? { apr: work(extraCents, 'apr'), smallest: work(extraCents, 'smallest') } : null;
  const chosen = results?.[order];
  const minimums = work(0, order);
  const dearer = results && results.apr.months !== null && results.smallest.months !== null ? dollars(results.smallest.interestCents) - dollars(results.apr.interestCents) : 0;
  const measure = <button disabled={busy} onClick={() => void save('POST', '/api/cards/start-progress', undefined)}>Measure my progress from today</button>;
  const lower = start ? start.cents - owed : 0;
  return (
    <Screen title="Pay off my cards" wide>
      <CardSwitch at="payoff" />
      {noApr.length > 0 && <Notice><strong>Not counted yet: {names(noApr)}.</strong> <a href={`#/cards/${noApr[0]!.id}`}>Enter the APR</a>, so this does not have to guess.</Notice>}
      {stopped.length > 0 && <Notice>{names(stopped)} {stopped.length > 1 ? 'are' : 'is'} left out because you are not paying {stopped.length > 1 ? 'them' : 'it'} now.</Notice>}
      {growing.length > 0 && (
        <p className="problem"><strong>The minimum is not enough.</strong> On {names(growing)}, it does not cover the monthly interest, so the balance grows unless you pay more.</p>
      )}
      <div className="page-grid">
        {counted.length > 0 && (
          <div className="stack">
            <div aria-live="polite">
              {chosen && (chosen.paidOffIn === null || chosen.months === null
                ? <p className="problem"><strong>Not paid off within 50 years.</strong></p>
                : <div className="panel">
                  <p className="figure">Paid off in {showMonth(chosen.paidOffIn)}.</p>
                  <p>That is {howLong(chosen.months)}, with {about(chosen.interestCents)} in interest.</p>
                  <span className="timeline" aria-hidden="true"><i /><b /><i /></span>
                  <p className="row-top"><span>{showMonth(monthOf(state.nextSession))}</span><span className="amount">{showMonth(chosen.paidOffIn)}</span></p>
                  {extraCents! > 0 && <p>{minimums.months === null
                    ? 'Paying only the minimums would not finish within 50 years.'
                    : `Compared with paying only the minimums: ${minimums.months > chosen.months ? `${howLong(minimums.months - chosen.months)} sooner` : 'the same month'}, and ${about(minimums.interestCents - chosen.interestCents)} less interest.`}</p>}
                </div>)}
            </div>
            <MoneyField label="Extra to pay each month" hint="On top of the minimums. Try different amounts. Nothing is saved." value={extra} onValue={setExtra} />
            {!clear && <Problem text="That is not a clear amount. Type it like 50.00." />}
            {results && counted.length > 1 && (
              <fieldset>
                <legend>Which card gets the extra money?</legend>
                {ORDERS.map(([value, label, why]) => (
                  <label key={value} className="check">
                    <input type="radio" name="order" checked={order === value} onChange={() => setOrder(value)} />
                    <span>{label}<small>{why} {outcome(results[value])}</small></span>
                  </label>
                ))}
                {dearer !== 0 && <p>Smallest balance first costs {about(Math.abs(dearer))} {dearer > 0 ? 'more' : 'less'}.</p>}
                {order !== cardOrder && <>
                  <Notice>Your bill sessions use {ORDERS.find(([v]) => v === cardOrder)![1].toLowerCase()} now. Changing it applies to the next plan you agree, for everyone here.</Notice>
                  <button className="primary" disabled={busy} onClick={() => void save('PUT', '/api/settings/card-order', { order })}>Use {ORDERS.find(([v]) => v === order)![1].toLowerCase()} from now on</button>
                </>}
              </fieldset>
            )}
          </div>
        )}
        <div className="stack">
          <section className="card">
            <h2>Owed on cards now</h2>
            <p className="figure">{formatMoney(owed)}</p>
            {start && <>
              <Bar part={lower} whole={start.cents} />
              <p>{lower === 0 ? `The same as on ${showDate(start.date)}.` : `${formatMoney(Math.abs(lower))} ${lower > 0 ? 'less' : 'more'} than on ${showDate(start.date)}.`}</p>
            </>}
            <Problem text={error} />
            {start
              ? <details><summary>Start over</summary><p>This forgets the amount from {showDate(start.date)}.</p>{measure}</details>
              : measure}
          </section>
          {chosen && (
            <section>
              <h2>When each card is paid off</h2>
              <div className="rows">
                {[...chosen.cards].sort((a, b) => ((a.paidOffIn ?? '9999') < (b.paidOffIn ?? '9999') ? -1 : 1)).map((c) => (
                  <Row key={c.cardId} href={`/cards/${c.cardId}`} title={c.name} amount={c.paidOffIn ? showMonth(c.paidOffIn) : 'Not at this amount'} detail={`${about(c.interestCents)} in interest`} />
                ))}
              </div>
            </section>
          )}
          {counted.length > 0 && (
            <section>
              <h2>Make it happen</h2>
              <p>Set "Extra card payment" in <a href="#/plans">your monthly plan</a>. This estimate keeps paying the same total after a card is finished. "Whatever is left" does that by itself. With a set amount, raise it by the finished card's minimum.</p>
              <p className="hint">These are estimates. They assume no new purchases or fees, the same APR, and that you keep paying today's minimums even as the card company lowers them.</p>
            </section>
          )}
        </div>
      </div>
    </Screen>
  );
}
