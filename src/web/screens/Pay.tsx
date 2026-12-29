import { useState } from 'react';
import { activeDue, cardMinimum, countsAsMinimum, duesUntil, formatMoney, isRepeating, isUnusual, isWeekly, owedFor, parseMoney, usualRoom } from '../../money/index.ts';
import type { AppState } from '../../server/store.ts';
import { backTo, newPaymentId } from '../nav.ts';
import { asText, Field, Form, minimumPaid, MoneyField, Notice, partPaid, Problem, Screen, Select, showDate, useApp, useSave } from '../ui.tsx';
import { NotesRow } from './Notes.tsx';
import { asksPaidFrom, PaidFromSelect, usualAccount } from './PaidFrom.tsx';

export type Payable = {
  key: string; label: string; suggestedCents: number; fromSavingsCents: number; dues: string[];
  /** The amount is known, so it can be filled in. */
  sure: boolean;
};

/** Pay at the biller, come back, say whether it worked, then record what was really paid. */
export function PayItem({ item, payerId, onPaid }: { item: Payable; payerId: string; onPaid: (state: AppState, cents: number, covered: number, inParts: boolean) => void }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [stage, setStage] = useState<'pay' | 'ask' | 'record' | 'rest' | 'unusual'>('pay');
  const [id] = useState(newPaymentId);
  const [typed, setAmount] = useState<string | null>(null);
  const [paidOn, setPaidOn] = useState(state.today);
  const [payer, setPayer] = useState(payerId);
  const [confirmation, setConfirmation] = useState('');
  const [note, setNote] = useState('');
  const [pickedFrom, setPickedFrom] = useState<string | null>(null);
  const refId = item.key.slice(5);
  const bill = item.key.startsWith('bill:') ? state.bills.find((b) => b.id === refId) : undefined;
  /** A weekly bill is paid one date at a time, so its other dates are never closed unless someone says so. */
  const byDate = bill !== undefined && isWeekly(bill);
  const [covers, setCovers] = useState(String(byDate ? 1 : Math.max(1, item.dues.length)));
  const card = bill ? undefined : state.cards.find((c) => c.id === refId);
  const from = bill ?? card;
  if (!from) return <p>This was removed.</p>;
  const held = state.funds.find((f) => f.billId === refId);
  const heldIn = state.accounts.find((a) => a.id === held?.accountId)?.name;
  // A debt with no due date, or a card, has no usual amount.
  const usualFor = (dues: number) => (bill?.nextDue ? owedFor(bill, dues) : 0);
  const usual = usualFor(byDate ? 1 : Math.max(1, item.dues.length));
  const asked = byDate ? usualFor(Number(covers)) : item.suggestedCents;
  const amount = typed ?? (item.sure ? asText(asked) : '');
  const fromSavings = Math.min(item.fromSavingsCents, byDate ? usual : item.fromSavingsCents);
  const rest = (byDate ? usual : item.suggestedCents) - fromSavings;
  const listed = state.session?.items?.find((i) => i.key === item.key);
  /** What is still due on a card's minimum. 0 when this payment is only extra. */
  const minimumLeft = card && (listed ? !listed.extraOnly : countsAsMinimum(card, paidOn)) ? cardMinimum(card) : 0;
  /** Not one place: a bill's own savings first, or no checking account to name. */
  const mixed = (held?.balanceCents ?? 0) > 0 ? `Its savings first, then ${bill?.paidFrom === 'other' ? 'somewhere else' : 'checking'}` : undefined;
  const usualFrom = mixed ? '' : bill?.paidFrom === 'other' ? 'untracked' : usualAccount(state);
  const paidFrom = pickedFrom ?? usualFrom;
  const record = (cents: number, why: string | null, restOwed?: boolean) => {
    const duesCovered = Number(covers);
    void save('POST', '/api/pay', { id, key: item.key, amountCents: cents, paidOn, payerId: payer, confirmation: confirmation.trim() || null, duesCovered, note: why, ...(bill && item.dues[0] && { due: item.dues[0] }), ...(paidFrom !== usualFrom && { paidFrom }), ...(restOwed !== undefined && { restOwed }) },
      (s) => onPaid(s, cents, duesCovered, restOwed === true || (bill?.partPaidCents ?? 0) > 0));
  };

  if (stage === 'rest') {
    const cents = parseMoney(amount)!;
    const expected = card ? minimumLeft : usualFor(Number(covers));
    const restCents = expected - cents;
    const usually = card ? (card.partPaidCents ? `${item.label} still needs ${formatMoney(expected)} of its minimum` : `The minimum for ${item.label} is ${formatMoney(expected)}`)
      : bill?.partPaidCents ? `${item.label} has ${formatMoney(expected)} left to pay` : `${item.label} is usually ${formatMoney(expected)}`;
    return (
      <>
        <h3>Is the rest {card ? 'of the minimum ' : ''}still owed?</h3>
        <Notice><strong>You entered {formatMoney(cents)}. {usually}.</strong> That is {formatMoney(restCents)} less.</Notice>
        <Problem text={error} />
        <button className="primary" disabled={busy} onClick={() => record(cents, null, true)}>Yes, {formatMoney(restCents)} is still owed</button>
        <p className="hint">It stays on your list with the same due date until you pay it.</p>
        {card ? <button disabled={busy} onClick={() => record(cents, null, false)}>No, nothing more is due now</button>
          : <button disabled={busy} onClick={() => (isUnusual(expected, cents) ? setStage('unusual') : record(cents, null))}>No, {formatMoney(cents)} was the whole bill</button>}
        <button disabled={busy} onClick={() => { setError(null); setStage('record'); }}>Let me check the amount</button>
      </>
    );
  }

  if (stage === 'unusual') {
    const cents = parseMoney(amount)!;
    const expected = usualFor(Number(covers));
    return (
      <>
        <h3>Is that amount right?</h3>
        <Notice><strong>You entered {formatMoney(cents)}. {item.label} is usually {formatMoney(expected)}.</strong> That is {formatMoney(Math.abs(cents - expected))} {cents > expected ? 'more' : 'less'}.</Notice>
        <button className="primary" disabled={busy} onClick={() => { setError(null); setStage('record'); }}>Let me check the amount</button>
        <Form busy={busy} error={error} action={`It's right, save ${formatMoney(cents)}`} onSubmit={() => {
          if (!note.trim()) return setError('Enter a short reason, so you both know later.');
          record(cents, note.trim());
        }}>
          <Field label="Why is it different?" hint="For example: a price increase, or a late fee." maxLength={500} value={note} onValue={setNote} />
        </Form>
      </>
    );
  }

  if (stage === 'record') {
    const whatItCovers = item.dues.length > 1 && (
      <Select label="What does this payment cover?" value={covers} onValue={setCovers}
        options={item.dues.map((d, i): [string, string] => [String(i + 1), i === 0 ? `Only the one due ${showDate(d)}` : `Everything up to ${showDate(d)}`]).sort((a, b) => (byDate ? 1 : -1) * (Number(a[0]) - Number(b[0])))} />
    );
    return (
      <Form busy={busy} error={error} action="Save this payment" goBack={() => setStage('pay')} onSubmit={() => {
        const cents = parseMoney(amount);
        if (cents === null || cents < 0) return setError('Enter what you really paid, like 45.00. If nothing was due, enter 0.');
        const expected = usualFor(Number(covers));
        const atLeast = card ? minimumLeft : expected;
        // An estimate that comes in a little low is an ordinary bill, so it is not worth a question.
        if (cents > 0 && cents < atLeast && (!bill?.amountIsEstimate || isUnusual(expected, cents))) {
          setError(null);
          return setStage('rest');
        }
        if (isUnusual(expected, cents)) {
          setError(null);
          return setStage('unusual');
        }
        record(cents, null);
      }}>
        {byDate && whatItCovers}
        <MoneyField label="How much did you really pay?" hint={item.sure ? undefined : `The estimate was ${formatMoney(asked)}.`} value={amount} onValue={setAmount} />
        {!byDate && whatItCovers}
        {asksPaidFrom(state) && <PaidFromSelect value={paidFrom} onValue={setPickedFrom} usual={mixed} />}
        <Field label="Confirmation number (optional)" value={confirmation} onValue={setConfirmation} autoComplete="off" />
        <details>
          <summary>Paid {paidOn === state.today ? 'today' : showDate(paidOn)} by {state.people.find((p) => p.id === payer)?.name}</summary>
          <Field label="Date paid" type="date" max={state.today} value={paidOn} onValue={setPaidOn} />
          <Select label="Who paid?" value={payer} onValue={setPayer} options={state.people.map((p) => [p.id, p.name])} />
          {!asksPaidFrom(state) && <PaidFromSelect value={paidFrom} onValue={setPickedFrom} usual={mixed} />}
        </details>
      </Form>
    );
  }
  if (stage === 'ask') {
    return (
      <>
        <h3>Did the payment go through?</h3>
        <button className="primary" onClick={() => setStage('record')}>Yes, it went through</button>
        <button onClick={() => setStage('pay')}>No, not yet</button>
      </>
    );
  }
  return (
    <>
      {item.dues.length > 0 && <p>{item.dues.length > 1 ? `${item.dues.length} ${byDate ? 'dates' : 'are due'}: ` : 'Due '}{item.dues.map(showDate).join(', ')}</p>}
      {bill && partPaid(bill) && <p><strong>{partPaid(bill)}.</strong> The rest is still owed.</p>}
      {card && minimumLeft > 0 && minimumPaid(card) && <p><strong>{minimumPaid(card)}.</strong> The other {formatMoney(minimumLeft)} is still owed.</p>}
      {bill?.notes && <p className="notes">{bill.notes}</p>}
      {fromSavings > 0 && (
        <Notice><strong>Pay {formatMoney(fromSavings)} of this from its savings{heldIn && ` in ${heldIn}`}.</strong>
          {rest > 0 ? ` The other ${formatMoney(rest)} comes from checking.` : " It does not come out of this month's money."}</Notice>
      )}
      {bill?.paidFrom === 'other' && <p>This one is paid from somewhere else, not from checking.</p>}
      {bill?.autopay && <Notice><strong>This is on autopay.</strong> Check that the payment went through, then record it.</Notice>}
      {usual > 0 && !bill?.partPaidCents && <p>Usually {formatMoney(usual)}{byDate && ' each time'}. If they ask for more than {formatMoney(usual + usualRoom(usual))}, find out why before you pay.</p>}
      {from.website && <a className="button primary" href={from.website} target="_blank" rel="noreferrer" onClick={() => setStage('ask')}>{bill?.autopay ? 'Check on their website' : 'Pay on their website'}</a>}
      {from.phone && <a className={`button${from.website ? '' : ' primary'}`} href={`tel:${from.phone.replace(/[^+\d]/g, '')}`} onClick={() => setStage('ask')}>Call {from.phone}</a>}
      <button className={from.website || from.phone ? '' : 'primary'} onClick={() => setStage('record')}>I've paid it</button>
      <NotesRow kind={bill ? 'bill' : 'card'} id={refId} />
    </>
  );
}

/** Asks whether a changed amount should become the usual one. */
export function UpdateExpected({ billId, cents, onDone }: { billId: string; cents: number; onDone: () => void }) {
  const { state } = useApp();
  const { busy, save } = useSave();
  const bill = state.bills.find((b) => b.id === billId)!;
  return (
    <div className="card">
      <h2>✓ {bill.name} is recorded</h2>
      <p>You paid {formatMoney(cents)}, and {formatMoney(bill.expectedCents)} was expected. Expect {formatMoney(cents)} from now on?</p>
      <button className="primary" disabled={busy} onClick={() => void save('PUT', `/api/bills/${billId}/expected`, { expectedCents: cents }, onDone)}>Yes, expect {formatMoney(cents)}</button>
      <button disabled={busy} onClick={onDone}>No, keep {formatMoney(bill.expectedCents)}</button>
    </div>
  );
}
/** True when the amount paid is different enough to ask about. */
export const asksToUpdate = (state: AppState, key: string, cents: number, covered: number) => {
  const bill = state.bills.find((b) => `bill:${b.id}` === key);
  return bill !== undefined && isRepeating(bill) && !(isWeekly(bill) && bill.amountIsEstimate) && !bill.notPaying && covered === 1 && cents !== bill.expectedCents;
};

/** Paying one bill, debt or card on any day, without a session. */
export function PayScreen({ kind, id }: { kind: string; id: string }) {
  const { state } = useApp();
  const [done, setDone] = useState<{ cents: number; ask: boolean } | null>(null);
  const bill = kind === 'bill' ? state.bills.find((b) => b.id === id) : undefined;
  const card = kind === 'card' ? state.cards.find((c) => c.id === id) : undefined;
  const [first] = useState(() => {
    const due = bill && activeDue(bill);
    const cents = bill ? (bill.nextDue ? owedFor(bill) : 0) : card ? cardMinimum(card) : 0;
    const saved = state.funds.find((f) => f.billId === id)?.balanceCents ?? 0;
    return { key: `${kind}:${id}`, label: bill?.name ?? card?.name ?? '', suggestedCents: cents, fromSavingsCents: Math.min(saved, cents), dues: !bill || !due ? [] : isWeekly(bill) && due < state.today ? duesUntil(bill, state.today) : [due], sure: !!bill?.nextDue && !bill.amountIsEstimate };
  });
  const back = backTo(kind === 'bill' ? `/bills/${id}` : `/cards/${id}`);
  if (!bill && !card) return <Screen title="Not found" back="/"><p>It may have been removed.</p></Screen>;
  return (
    <Screen title={`Pay ${first.label}`} back={back}>
      {done?.ask ? <UpdateExpected billId={id} cents={done.cents} onDone={() => setDone({ ...done, ask: false })} />
        : done ? <><p className="good"><strong>✓ Recorded.</strong></p><a className="button primary" href="#/">Done</a></>
          : <PayItem item={first} payerId={state.me.id} onPaid={(s, cents, covered, inParts) => setDone({ cents, ask: !inParts && asksToUpdate(s, first.key, cents, covered) })} />}
    </Screen>
  );
}
