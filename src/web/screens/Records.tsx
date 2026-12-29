import { useEffect, useState } from 'react';
import { formatMoney, isMonthKey, parseMoney, sum } from '../../money/index.ts';
import { api } from '../api.ts';
import { branding } from '../branding.ts';
import { downloadCsv } from '../csv.ts';
import { findPayments, monthsOf, yearsOf, yearTotals } from '../records.ts';
import type { Paid } from '../records.ts';
import { asText, Check, count, EmptyState, Field, Form, Goal, MoneyField, Notice, Problem, Row, Screen, Select, showDate, showMonth, useApp, useSave } from '../ui.tsx';
import { PaidFromSelect, UNTRACKED } from './PaidFrom.tsx';
import { Line, Total } from './Report.tsx';

/** Every payment, newest first. null until they arrive. */
function usePayments() {
  const { run, error, busy, save } = useSave();
  const [rows, setRows] = useState<Paid[] | null>(null);
  // Loads once, when the screen opens.
  useEffect(() => { void run(async () => setRows(await api<Paid[]>('GET', '/api/payments'))); }, []);
  return { rows, setRows, error, busy, save };
}
/** Browsers suggest the page title as the name of a PDF. */
export function useTitle(title: string) {
  useEffect(() => {
    const before = document.title;
    document.title = `${branding.shortName} ${title}`;
    return () => { document.title = before; };
  }, [title]);
}
export function NotReal() {
  const { state } = useApp();
  if (!state.practice && !state.settings.sampleData) return null;
  return <p className="notice"><strong>{state.practice ? 'Practice.' : 'Sample data.'}</strong> These are not real records.</p>;
}

export function Payments() {
  const { state } = useApp();
  const { rows, setRows, error, busy, save } = usePayments();
  const [words, setWords] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const monthOfRow = (p: Paid) => (p.month ?? p.paidOn).slice(0, 7);
  const totals = new Map<string, number>();
  for (const p of rows ?? []) totals.set(monthOfRow(p), (totals.get(monthOfRow(p)) ?? 0) + p.amountCents);
  const compare = (month: string, back: number, name: string) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const then = totals.get(new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7));
    const diff = then === undefined ? null : totals.get(month)! - then;
    return diff === null ? null : diff === 0 ? `Same as ${name}` : `${formatMoney(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${name}`;
  };
  /** Only where it is not the usual account. */
  const cameFrom = (p: Paid) => {
    if (p.paidFrom === null || p.paidFrom === `account:${state.billsFrom}`) return null;
    if (p.paidFrom === 'untracked') return ` · paid from ${UNTRACKED.replace('An', 'an')}`;
    const account = state.accounts.find((a) => p.paidFrom === `account:${a.id}`)?.name;
    return ` · paid from ${account ?? (p.paidFrom.startsWith('account:') ? 'a closed account' : 'savings')}`;
  };
  const payment = (p: Paid) => (
    <div key={p.id} className="payment">
      <p className="row-top"><strong>{p.label}</strong> <span className="amount">{formatMoney(p.amountCents)}</span></p>
      <small>{showDate(p.paidOn)} · {p.paidBy}{p.confirmation && ` · confirmation ${p.confirmation}`}{p.note && ` · not the usual amount: ${p.note}`}{cameFrom(p)}</small>
      {p.paidFrom !== 'untracked' && <Check label="It has left the account" checked={p.cleared === 1} onValue={(cleared) => {
        if (busy) return;
        void save('POST', '/api/payments/cleared', { ids: [p.id], cleared }, () => setRows((r) => r!.map((x) => (x.id === p.id ? { ...x, cleared: Number(cleared) } : x))));
      }} />}
      <a className="quiet" href={`#/payment/${p.id}`} aria-label={`Correct or remove ${p.label}, ${showDate(p.paidOn)}`}>Correct or remove</a>
    </div>
  );
  const searching = words.trim() !== '' || from !== '' || to !== '';
  const found = findPayments(rows ?? [], words, from, to);
  const years = yearsOf(rows ?? []);
  return (
    <Screen title="Payments">
      <Problem text={error} />
      {rows?.length === 0 && <p>No payments recorded yet.</p>}
      {rows !== null && rows.length > 0 && (
        <>
          <Field label="Find a payment" hint="A name, amount, confirmation number or note." type="search" value={words} onValue={setWords} />
          <details>
            <summary>Choose dates or save a spreadsheet</summary>
            <Field label="From" type="date" value={from} onValue={setFrom} />
            <Field label="To" type="date" value={to} onValue={setTo} />
            <button disabled={found.length === 0} onClick={() => downloadCsv(`duewright-payments-${state.today}.csv`, [
              ['Date paid', 'Paid to', 'Amount', 'Paid by', 'Confirmation', 'Note', 'Bill month', 'Left the account'],
              ...found.map((p) => [p.paidOn, p.label, p.amountCents / 100, p.paidBy, p.confirmation, p.note, p.month, p.cleared === 1 ? 'yes' : 'no']),
            ])}>Save {searching ? count(found.length, 'payment') : 'all payments'} as a spreadsheet</button>
            <p className="hint">It opens in Excel, Google Sheets or LibreOffice. Keep it somewhere private.</p>
          </details>
        </>
      )}
      {searching && (
        <section>
          <h2 aria-live="polite">{found.length === 0 ? 'Nothing found' : `${count(found.length, 'payment')}, ${formatMoney(sum(found.map((p) => p.amountCents)))}`}</h2>
          {found.length > 0 && <div className="card">{found.map(payment)}</div>}
        </section>
      )}
      {!searching && years.length > 0 && (
        <div className="rows">
          <Row href="/compare" title="Compare months" detail="Paid, saved and owed on cards" goes />
          {years.map((y) => <Row key={y} href={`/year/${y}`} title={`Year report for ${y}`} goes />)}
        </div>
      )}
      {!searching && [...totals].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([month, total], i) => (
        <details key={month} open={i === 0}>
          <summary>{showMonth(month)}: {formatMoney(total)}</summary>
          <p className="hint">{[compare(month, 1, 'the month before'), compare(month, 12, 'a year earlier')].filter(Boolean).join(' · ')}</p>
          {state.completedMonths.filter((m) => m.startsWith(month)).map((m) => <a key={m} className="button compact" href={`#/report/${m}`}>{isMonthKey(m) ? 'Report to print' : `Report for ${showDate(m)}`}</a>)}
          {rows!.filter((p) => monthOfRow(p) === month).map(payment)}
        </details>
      ))}
    </Screen>
  );
}

/** For a payment that was typed wrong, or never made. */
export function PaymentForm({ id }: { id: string }) {
  const { rows, error: loadError } = usePayments();
  const p = rows?.find((r) => r.id === id);
  if (rows === null) return <Screen title="Correct a payment" back="/payments"><Problem text={loadError} />{!loadError && <p>One moment…</p>}</Screen>;
  if (!p) return <Screen title="Payment not found" back="/payments"><p>It may have been removed already.</p></Screen>;
  if (p.inOpenSession) {
    return (
      <Screen title={p.label} back="/payments">
        <Notice><strong>This payment is in the session that is open now.</strong> Open the session, then its list, and press Take this back.</Notice>
        <a className="button primary" href="#/session">Go to the session</a>
      </Screen>
    );
  }
  return <CorrectPayment payment={p} />;
}
function CorrectPayment({ payment: p }: { payment: Paid }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [amount, setAmount] = useState(asText(p.amountCents));
  const [paidOn, setPaidOn] = useState(p.paidOn);
  const [payerId, setPayerId] = useState(p.payerId);
  const [confirmation, setConfirmation] = useState(p.confirmation ?? '');
  const [paidFrom, setPaidFrom] = useState(p.paidFrom ?? '');
  const [removed, setRemoved] = useState(false);
  const [kind, refId] = (p.key ?? '').split(':');
  const bill = kind === 'bill' ? state.bills.find((b) => b.id === refId) : undefined;
  if (removed) {
    return (
      <Screen title="Payment removed" back="/payments">
        <p className="good"><strong>✓ The {formatMoney(p.amountCents)} payment for {p.label} is gone.</strong></p>
        {bill?.nextDue && !bill.endDate && <p>{p.label} is now due {showDate(bill.nextDue)}. If that is not right, <a href={`#/bills/${bill.id}`}>correct it on the bill</a>.</p>}
        {p.key && !bill?.endDate && <a className="button" href={`#/pay/${kind}/${refId}`}>Record it again</a>}
        <a className="button primary" href="#/payments">Done</a>
      </Screen>
    );
  }
  return (
    <Screen title={`Correct ${p.label}`} back="/payments">
      <p>This only changes your records. It does not touch the payment itself.</p>
      <Form busy={busy} error={error} action="Save the correction" onSubmit={() => {
        const amountCents = parseMoney(amount);
        if (amountCents === null || amountCents < 0) return setError('Enter what was really paid, like 45.00.');
        if (!paidOn) return setError('Enter the date it was paid.');
        void save('PUT', `/api/payments/${p.id}`, { amountCents, paidOn, payerId, confirmation: confirmation.trim() || null, ...(paidFrom !== (p.paidFrom ?? '') && { paidFrom }) }, '/payments');
      }}>
        <MoneyField label="How much was really paid?" value={amount} onValue={setAmount} {...(p.key && { hint: 'Balances and savings change by the difference. The next due date stays as it is.' })} />
        <PaidFromSelect value={paidFrom} onValue={setPaidFrom} />
        <Field label="Date paid" type="date" max={state.today} value={paidOn} onValue={setPaidOn} />
        <Select label="Who paid?" value={payerId} onValue={setPayerId} options={state.people.map((x) => [x.id, x.name])} />
        <Field label="Confirmation number (optional)" value={confirmation} onValue={setConfirmation} autoComplete="off" />
      </Form>
      <details>
        <summary>This payment was never made</summary>
        <p>Removing it puts back what it changed: savings, what is owed, and the due date if nothing has moved it since.</p>
        <button disabled={busy} onClick={() => void save('POST', `/api/payments/${p.id}/remove`, undefined, () => setRemoved(true))}>Remove this payment</button>
      </details>
    </Screen>
  );
}

/** Totals for one calendar year, on screen or on paper. */
export function YearReport({ year }: { year: string }) {
  const { state } = useApp();
  const { rows, error } = usePayments();
  useTitle(`year ${year}`);
  const totals = yearTotals(rows ?? [], year);
  const months = state.completedMonths.filter((m) => m.startsWith(`${year}-`)).length;
  const people = new Map<string, number>();
  for (const p of (rows ?? []).filter((r) => r.paidOn.startsWith(`${year}-`))) people.set(p.paidBy, (people.get(p.paidBy) ?? 0) + 1);
  const goals = state.funds.filter((f) => f.balanceCents > 0 || !state.bills.find((b) => b.id === f.billId)?.endDate);
  const cards = state.cards.filter((c) => c.endDate === null);
  return (
    <Screen title={`${year} report`} back="/payments">
      <img className="logo print-only" src={branding.logo.full} alt={branding.fullName} />
      <NotReal />
      <Problem text={error} />
      {rows !== null && totals.length === 0 && <p>No payments were recorded in {year}.</p>}
      {totals.length > 0 && (
        <>
          <p>{count(months, 'bill session')} finished. Payments recorded: {[...people].map(([name, n]) => `${name} ${n}`).join(', ')}.</p>
          <button className="primary" onClick={() => window.print()}>Print or save as PDF</button>
          <button onClick={() => downloadCsv(`duewright-${year}.csv`, [['Paid to', 'Payments', 'Total'], ...totals.map((t) => [t.label, t.times, t.cents / 100])])}>Save as a spreadsheet</button>
          <section>
            <h2>Paid in {year}</h2>
            <div className="rows">
              {totals.map((t) => (t.key
                ? <Row key={t.key} href={`/bill-history/${t.key.replace(':', '/')}`} title={t.label} amount={formatMoney(t.cents)} detail={count(t.times, 'payment')} />
                : <Line key={t.label} title={t.label} amount={formatMoney(t.cents)} detail={count(t.times, 'payment')} />))}
              <Total cents={sum(totals.map((t) => t.cents))} />
            </div>
            <p className="hint">By the date paid, so a bill paid early counts in the year the money went out.</p>
          </section>
          {goals.length > 0 && (
            <section>
              <h2>Savings on {showDate(state.today)}</h2>
              <div className="card">{goals.map((f) => <Goal key={f.id} title={f.label} amount={formatMoney(f.balanceCents)} />)}</div>
            </section>
          )}
          {cards.length > 0 && (
            <section>
              <h2>Owed on cards on {showDate(state.today)}</h2>
              <div className="rows">{cards.map((c) => <Line key={c.id} title={c.name} amount={formatMoney(c.balanceCents)} />)}<Total cents={sum(cards.map((c) => c.balanceCents))} /></div>
            </section>
          )}
        </>
      )}
    </Screen>
  );
}

const MONTHS = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2030, i, 1))));
/** What one bill or card was paid each month, with two years side by side. */
export function BillHistory({ kind, id }: { kind: string; id: string }) {
  const { state } = useApp();
  const { rows, error } = usePayments();
  const key = `${kind}:${id}`;
  const mine = (rows ?? []).filter((p) => p.key === key);
  const years = yearsOf(mine);
  const [picked, setPicked] = useState<string | null>(null);
  const name = [...state.bills, ...state.cards].find((x) => x.id === id)?.name ?? mine[0]?.label ?? 'Not found';
  useTitle(name);
  const newest = years[0];
  const other = picked ?? years[1];
  const shown = [newest, other].filter((y) => y !== undefined);
  const columns = shown.map((y) => monthsOf(mine, key, y));
  const money = (cents: number | null) => (cents === null ? '–' : formatMoney(cents));
  return (
    <Screen title={name} back={kind === 'card' ? `/cards/${id}` : `/bills/${id}`}>
      <NotReal />
      <Problem text={error} />
      {rows !== null && !newest && <EmptyState>No payments recorded yet.</EmptyState>}
      {newest && (
        <>
          {years.length > 2 && <Select label={`Compare ${newest} with`} value={other!} onValue={setPicked} options={years.slice(1).map((y) => [y, y])} />}
          <div className="card">
            <table>
              <caption>Paid each month, by the date paid</caption>
              <thead><tr><th scope="col">Month</th>{shown.map((y) => <th key={y} scope="col">{y}</th>)}</tr></thead>
              <tbody>{MONTHS.map((m, i) => <tr key={m}><th scope="row">{m}</th>{columns.map((c, at) => <td key={shown[at]}>{money(c[i]!)}</td>)}</tr>)}</tbody>
              <tfoot><tr><th scope="row">Total</th>{columns.map((c, at) => <td key={shown[at]}>{formatMoney(sum(c.map((x) => x ?? 0)))}</td>)}</tr></tfoot>
            </table>
          </div>
          <button onClick={() => window.print()}>Print or save as PDF</button>
        </>
      )}
    </Screen>
  );
}
