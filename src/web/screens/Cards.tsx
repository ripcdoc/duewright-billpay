import { useState } from 'react';
import { formatMoney, parseMoney, payoff, payoffCards, monthOf } from '../../money/index.ts';
import type { AppState, CardRecord } from '../../server/store.ts';
import { Icon } from '../icons.tsx';
import { backTo } from '../nav.ts';
import { asText, EmptyState, Field, Form, minimumPaid, MoneyField, Notice, readAmounts, Row, Screen, SessionOpenNote, showMonth, useApp, useSave } from '../ui.tsx';
import { describeChoice } from './Bills.tsx';
import { NotesRow } from './Notes.tsx';

/** What the plan already adds to card minimums each month. "Whatever is left" is not known ahead, so it counts as nothing. */
export const startingExtra = (state: AppState) => {
  const extra = state.plans.find((p) => p.id === 'normal')?.settings.extraCard;
  return extra?.mode === 'fixed' ? extra.cents : 0;
};

const cardName = (c: CardRecord) => c.name + (c.lastFour ? ` ··${c.lastFour}` : '');
const cardDetail = (c: CardRecord) => c.notPaying ? describeChoice(c.notPaying)
  : `${minimumPaid(c) || `Minimum ${formatMoney(c.minimumCents)}`} · ${c.aprBasisPoints === null ? 'APR not entered' : `${(c.aprBasisPoints / 100).toFixed(2)}% APR`}${c.limitCents ? ` · ${limitUsed(c)}% of limit` : ''}`;

export const CardRow = ({ card: c }: { card: CardRecord }) => <Row href={`/cards/${c.id}`} icon="cards" title={cardName(c)} amount={formatMoney(c.balanceCents)} detail={cardDetail(c)} />;

export const PayCard = ({ card: c }: { card: CardRecord }) => (
  <a className="pay-card" href={`#/cards/${c.id}`}>
    <span className="row-top"><Icon name="cards" size={1.75} /><strong>{cardName(c)} </strong></span>
    <span className="figure">{formatMoney(c.balanceCents)} </span>
    <span>{cardDetail(c)}</span>
  </a>
);

/** How much of a card's limit is used, in whole percent. null when the limit is not known. */
export const limitUsed = (c: CardRecord) => (c.limitCents ? Math.round((c.balanceCents / c.limitCents) * 100) : null);
const NEAR = 25;
const HIGH = 30;
/** Only information: it never changes who gets paid. */
export function LimitNote({ cards }: { cards: CardRecord[] }) {
  const near = cards.filter((c) => (limitUsed(c) ?? 0) >= NEAR);
  if (near.length === 0) return null;
  return (
    <Notice>
      {near.map((c) => <p key={c.id}><strong>{c.name} is at {limitUsed(c)}% of its limit{limitUsed(c)! < HIGH && `, close to ${HIGH}%`}.</strong></p>)}
      <p>Using {HIGH}% or more of a card's limit can lower a credit score. Your plan does not change because of it.</p>
    </Notice>
  );
}

/** Joins the two card screens into one area. */
export const CardSwitch = ({ at }: { at: 'cards' | 'payoff' }) => (
  <nav className="switch" aria-label="Credit cards">
    <a href="#/cards" aria-current={at === 'cards' ? 'page' : undefined}>Credit cards</a>
    <a href="#/payoff" aria-current={at === 'payoff' ? 'page' : undefined}>Pay off my cards</a>
  </nav>
);

export function Cards() {
  const { state } = useApp();
  const cards = state.cards.filter((c) => c.endDate === null);
  const { counted, noApr } = payoffCards(cards, state.today);
  // The date is only shown when nothing is missing from it.
  const done = noApr.length > 0 || counted.length === 0 ? null : payoff(counted, startingExtra(state), state.settings.cardOrder, monthOf(state.nextSession)).paidOffIn;
  return (
    <Screen title="Credit cards">
      <CardSwitch at="cards" />
      <p>Update the balance and minimum from each card's own site before you plan the month.</p>
      {cards.length === 0 && <EmptyState>No cards here yet.</EmptyState>}
      <LimitNote cards={cards} />
      {cards.length > 0 && <div>{cards.map((c) => <PayCard key={c.id} card={c} />)}</div>}
      {cards.some((c) => c.balanceCents > 0) && (
        <div className="rows"><Row href="/payoff" icon="month" title="Plan how to pay them off" detail={done ? `Paid off in ${showMonth(done)}.` : 'When you will be done, and how to get there sooner'} goes /></div>
      )}
      <a className="button" href="#/cards/new">Add a card</a>
    </Screen>
  );
}

export function CardForm({ id }: { id: string | null }) {
  const { state } = useApp();
  const old = state.cards.find((c) => c.id === id);
  const { busy, error, setError, save } = useSave();
  const [f, setF] = useState({
    name: old?.name ?? '', lastFour: old?.lastFour ?? '', balance: asText(old?.balanceCents ?? null), minimum: asText(old?.minimumCents ?? null),
    apr: old?.aprBasisPoints != null ? (old.aprBasisPoints / 100).toFixed(2) : '', dueDay: String(old?.dueDay ?? ''), limit: asText(old?.limitCents ?? null), website: old?.website ?? '', phone: old?.phone ?? '',
  });
  const set = (key: keyof typeof f) => (value: string) => setF((x) => ({ ...x, [key]: value }));
  if (id !== null && !old) return <Screen title="Card not found" back="/cards"><p>It may have been removed.</p></Screen>;
  function submit() {
    if (!f.name.trim()) return setError('Enter a name for this card.');
    if (f.lastFour && !/^\d{4}$/.test(f.lastFour)) return setError('Enter only the last four digits of the card.');
    const amounts = readAmounts({ balance: f.balance, minimum: f.minimum }, { balance: 'The balance', minimum: 'The minimum' }, parseMoney, setError);
    if (!amounts) return;
    const apr = f.apr.trim() === '' ? null : parseMoney(f.apr.replace('%', ''));
    if (f.apr.trim() !== '' && (apr === null || apr < 0)) return setError('Enter the APR like 24.99.');
    const dueDay = f.dueDay.trim() === '' ? null : Number(f.dueDay);
    if (dueDay !== null && !(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31)) return setError('Enter the due day as a number from 1 to 31.');
    const limit = f.limit.trim() === '' ? null : parseMoney(f.limit);
    if (f.limit.trim() !== '' && (limit === null || limit <= 0)) return setError('Enter the credit limit like 500.00, or leave it empty.');
    const site = f.website.trim();
    void save(id ? 'PUT' : 'POST', id ? `/api/cards/${id}` : '/api/cards', {
      name: f.name, lastFour: f.lastFour || null, website: site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : null, phone: f.phone.trim() || null,
      balanceCents: amounts.balance, minimumCents: amounts.minimum, aprBasisPoints: apr, dueDay, limitCents: limit,
    }, backTo('/cards'));
  }
  return (
    <Screen title={old?.name ?? 'Add a card'} back={backTo('/cards')}>
      {old && !old.endDate && <SessionOpenNote kind="card" isNew={false} />}
      {old?.notPaying && (
        <Notice>
          <p>{describeChoice(old.notPaying)}</p>
          <button disabled={busy} onClick={() => void save('POST', '/api/resume', { cardId: old.id })}>Switch it back on</button>
        </Notice>
      )}
      {old && <NotesRow kind="card" id={old.id} />}
      <Form onSubmit={submit} busy={busy} error={error} action="Save this card">
        <Field label="Card name" value={f.name} onValue={set('name')} />
        <Field label="Last four digits (optional)" hint="Never enter the full card number." inputMode="numeric" maxLength={4} value={f.lastFour} onValue={set('lastFour')} />
        <MoneyField label="Current balance" value={f.balance} onValue={set('balance')} />
        <MoneyField label="Minimum payment due" value={f.minimum} onValue={set('minimum')} />
        <Field label="APR (%)" hint={`Extra payments go to the ${state.settings.cardOrder === 'apr' ? 'highest APR' : 'smallest balance'} first.`} inputMode="decimal" placeholder="24.99" value={f.apr} onValue={set('apr')} />
        <Field label="Day of the month it is due (optional)" hint="Duewright reminds you before this day." inputMode="numeric" value={f.dueDay} onValue={set('dueDay')} />
        <MoneyField label="Credit limit (optional)" hint="To warn you near 30% of it, which can lower a credit score." value={f.limit} onValue={set('limit')} />
        <Field label="Card website (optional)" type="url" value={f.website} onValue={set('website')} />
        <Field label="Card phone (optional)" type="tel" value={f.phone} onValue={set('phone')} />
      </Form>
      {old && (
        <div className="stack">
          {old.endDate === null && <a className="button" href={`#/pay/card/${old.id}`}>Pay or record a payment</a>}
          <a className="button" href={`#/bill-history/card/${old.id}`}>What was paid each month</a>
          {!old.notPaying && <a className="button" href={`#/not-paying/${old.id}`}>Mark as Not paying</a>}
          <button disabled={busy} onClick={() => void save('POST', `/api/cards/${old.id}/retire`, {}, '/cards')}>Retire this card</button>
        </div>
      )}
    </Screen>
  );
}
