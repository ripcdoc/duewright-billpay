import { amountDue, formatMoney, isUnusual, sum } from '../../money/index.ts';
import type { BillRecord, Price } from '../../server/store.ts';
import { EmptyState, Notice, Problem, Row, Screen, showDate, useApp, useSave } from '../ui.tsx';
import { often } from './Bills.tsx';

const describeRise = ({ fromCents, toCents, since, kind }: NonNullable<Price['rise']>) => {
  const [more, from, to] = [toCents - fromCents, fromCents, toCents].map(formatMoney);
  if (kind === 'jump') return `${more} more, from ${from} to ${to} since ${showDate(since)}.`;
  if (kind === 'year') return `${more} more than a year ago. Lately about ${to}, and about ${from} at the same time last year.`;
  return `${more} more. Every payment since ${showDate(since)} was higher than the one before, from ${from} to ${to}.`;
};

/** Says when a bill has gone up, until someone has seen it. */
export function PriceRise({ bill }: { bill: BillRecord }) {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  const rise = state.prices.find((p) => p.billId === bill.id)?.rise;
  if (!rise) return null;
  return (
    <Notice>
      <p><strong>{bill.name} has gone up.</strong> {describeRise(rise)}</p>
      <Problem text={error} />
      <a className="button compact" href={`#/bill-history/bill/${bill.id}`}>See what was paid</a>
      <button className="compact" disabled={busy} onClick={() => void save('POST', `/api/bills/${bill.id}/price-seen`, undefined)}>OK, I've seen it</button>
    </Notice>
  );
}

/** For the plan: planned amounts that are far from what the bill has really cost lately. */
export function PlannedAmounts({ billIds }: { billIds: string[] }) {
  const { state } = useApp();
  const notes = state.prices.flatMap(({ billId, recentCents, rise }) => {
    const bill = state.bills.find((b) => b.id === billId);
    if (!bill || !billIds.includes(billId)) return [];
    if (recentCents !== null && isUnusual(recentCents, bill.expectedCents)) return [{ bill, text: `planned at ${formatMoney(bill.expectedCents)}, but lately it has been about ${formatMoney(recentCents)}.` }];
    return rise ? [{ bill, text: describeRise(rise) }] : [];
  });
  if (notes.length === 0) return null;
  return (
    <Notice>
      <strong>Check {notes.length === 1 ? 'this amount' : 'these amounts'}</strong>
      <ul>{notes.map(({ bill, text }) => <li key={bill.id}><a href={`#/bills/${bill.id}`}>{bill.name}</a>: {text}</li>)}</ul>
      <p>The plan uses each bill's expected amount. Tap a bill to change it.</p>
    </Notice>
  );
}

const yearly = (b: BillRecord) => Math.round((amountDue(b) * 12) / b.everyMonths!);

/** Everything paid for again and again, by what it costs in a year. */
export function Subscriptions() {
  const { state } = useApp();
  const regular = state.bills.filter((b) => b.endDate === null && b.everyMonths !== null && b.notPaying?.mode !== 'none' && b.notPaying?.mode !== 'paused' && amountDue(b) > 0)
    .sort((a, b) => yearly(b) - yearly(a));
  const flexible = regular.filter((b) => b.priority === 'flexible');
  const needed = regular.filter((b) => b.priority !== 'flexible');
  const list = (title: string, bills: BillRecord[]) => bills.length > 0 && (
    <section className="rows">
      <div className="group"><h2>{title}</h2><span className="amount">{formatMoney(sum(bills.map(yearly)))} a year</span></div>
      {bills.map((b) => <Row key={b.id} href={`/bills/${b.id}`} title={b.name} amount={formatMoney(yearly(b))} detail={`${formatMoney(amountDue(b))} · ${often(b).toLowerCase()}${b.autopay ? ' · autopay' : ''}`} />)}
    </section>
  );
  return (
    <Screen title="Subscriptions and regular bills">
      {regular.length === 0 ? <EmptyState>No regular bills yet. Add one, and its cost for a year shows up here.</EmptyState> : (
        <>
          <p>What each one costs in a year, biggest first. Is there anything here you no longer use?</p>
          {regular.map((b) => <PriceRise key={b.id} bill={b} />)}
          {list('Flexible', flexible)}
          {list('Needed', needed)}
          <p className="row total"><span>Everything, for a year</span><span className="amount">{formatMoney(sum(regular.map(yearly)))}</span></p>
          <p className="hint">These use each bill's expected amount. A bill is under Flexible when "How important is it?" says so. After you cancel something with the company, open it here and choose Retire this bill.</p>
          <button onClick={() => window.print()}>Print or save as PDF</button>
        </>
      )}
    </Screen>
  );
}
