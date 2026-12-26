import { useEffect, useState } from 'react';
import { formatMoney } from '../../money/index.ts';
import type { MonthTotals } from '../../server/report.ts';
import { api } from '../api.ts';
import { Bar, EmptyState, Problem, Screen, Select, showMonth, useApp, useSave } from '../ui.tsx';
import { NotReal } from './Records.tsx';

const SHOWN = 13;
const short = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** A bar for each month, beside its amount. It is a real table, so it reads aloud and prints like one. */
function Chart({ title, hint, months, of }: { title: string; hint: string; months: MonthTotals[]; of: (m: MonthTotals) => number | null }) {
  const known = months.flatMap((m) => { const cents = of(m); return cents === null ? [] : [{ month: m.month, cents }]; });
  const most = Math.max(...known.map((k) => k.cents), 0);
  const [before, last] = [known.at(-2), known.at(-1)];
  if (!last || most === 0) return null;
  const change = before ? last.cents - before.cents : 0;
  return (
    <section>
      <h2>{title}</h2>
      {before && <p>{showMonth(last.month)}: {change === 0 ? 'the same as' : `${formatMoney(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than`} {showMonth(before.month)}.</p>}
      <table className="card bars">
        <caption>{hint}</caption>
        <tbody>{months.map((m) => {
          const cents = of(m);
          return <tr key={m.month}><th scope="row">{short.format(new Date(`${m.month}-01T00:00:00Z`))}</th><td>{cents !== null && <Bar part={cents} whole={most} plain />}</td><td>{cents === null ? 'not kept' : formatMoney(cents)}</td></tr>;
        })}</tbody>
      </table>
    </section>
  );
}

/** Finished months side by side. */
export function CompareMonths() {
  const { state } = useApp();
  const { run, error } = useSave();
  const [all, setAll] = useState<MonthTotals[] | null>(null);
  const [span, setSpan] = useState('recent');
  // Again when a session is finished on another device.
  useEffect(() => { void run(async () => setAll(await api<MonthTotals[]>('GET', '/api/months'))); }, [state.completedMonths.length]);
  const months = span === 'recent' ? all?.slice(-SHOWN) : all;
  return (
    <Screen title="Compare months" back="/payments">
      <NotReal />
      <Problem text={error} />
      {all?.length === 0 && <EmptyState>Nothing to compare yet. Each month shows up here once its session is finished.</EmptyState>}
      {months && months.length > 0 && (
        <>
          {all!.length > SHOWN && <Select label="Show" value={span} onValue={setSpan} options={[['recent', `The last ${SHOWN} months`], ['all', 'Every month']]} />}
          <Chart title="Paid" hint="Everything paid, the same total as each monthly report" months={months} of={(m) => m.paidCents} />
          <Chart title="Savings" hint="Held in savings at the end of each session" months={months} of={(m) => m.savedCents} />
          <Chart title="Owed on cards" hint="Card balances at the end of each session" months={months} of={(m) => m.owedCents} />
          <button onClick={() => window.print()}>Print or save as PDF</button>
        </>
      )}
    </Screen>
  );
}
