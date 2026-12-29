import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { formatMoney, isMonthKey, isUnusual, sum } from '../../money/index.ts';
import type { Report } from '../../server/report.ts';
import { api } from '../api.ts';
import { branding } from '../branding.ts';
import { Goal, Problem, Screen, showDate, showSession, useApp, useSave } from '../ui.tsx';

const Part = ({ title, children }: { title: string; children: ReactNode }) => <section><h2>{title}</h2>{children}</section>;
export const Line = ({ title, amount, detail }: { title: string; amount: string; detail?: string }) => (
  <div className="row"><span className="row-main"><span className="row-top"><strong>{title}</strong><span className="amount">{amount}</span></span>{detail && <small>{detail}</small>}</span></div>
);
export const Total = ({ cents }: { cents: number }) => <p className="row total"><span>Total</span><span className="amount">{formatMoney(cents)}</span></p>;

type Paid = Report['payments'][number];
const describe = (p: Paid, planned?: string | false) => [
  planned, `${showDate(p.paidOn)}, ${p.paidBy}`, p.confirmation && `confirmation ${p.confirmation}`, p.note && `not the usual amount: ${p.note}`,
  p.fromFundCents > 0 ? `${formatMoney(p.fromFundCents)} from savings` : p.source === 'other' && 'paid from somewhere else', p.account && `paid from ${p.account}`,
].filter(Boolean).join(' · ');

/** One finished month on paper. Printing uses the print rules at the end of styles.css. */
export function MonthReport({ month }: { month: string }) {
  const { state } = useApp();
  const { run, error } = useSave();
  const [report, setReport] = useState<Report | null>(null);
  useEffect(() => { void run(async () => setReport(await api<Report>('GET', `/api/reports/${month}`))); }, [month]);
  // Browsers suggest the page title as the name of a PDF.
  useEffect(() => {
    const before = document.title;
    document.title = `${branding.shortName} ${month}`;
    return () => { document.title = before; };
  }, [month]);
  if (!report) return <Screen title="Monthly report" back="/payments"><Problem text={error} />{!error && <p>One moment…</p>}</Screen>;
  const { summary: s, payments, otherPayments } = report;
  const planned = (p: Paid) => {
    const item = s?.items.find((i) => i.key === p.key);
    if (!item) return undefined;
    if (item.kind === 'card') return item.plannedCents === 0 ? 'extra payment' : `minimum ${formatMoney(item.plannedCents)}`;
    if (item.status === 'part' || payments.filter((x) => x.key === p.key).length > 1) return `part of ${formatMoney(item.plannedCents)}`;
    const apart = p.amountCents - item.plannedCents;
    return `estimate ${formatMoney(item.plannedCents)}${isUnusual(item.plannedCents, p.amountCents) ? `, ${formatMoney(Math.abs(apart))} ${apart > 0 ? 'more' : 'less'} than usual` : ''}`;
  };
  const later = s?.items.filter((i) => i.weekly && (i.status === 'part' || i.status === 'skipped')) ?? [];
  const having = (status: string) => s?.items.filter((i) => i.status === status && !later.includes(i)) ?? [];
  const paidFor = (key: string) => sum(payments.filter((p) => p.key === key).map((p) => p.amountCents));
  const moved = s?.transfers.filter((t) => t.done) ?? [];
  const notMoved = s?.transfers.filter((t) => !t.done) ?? [];
  return (
    <Screen title={`${showSession(month)} report`} back="/payments">
      <img className="logo print-only" src={branding.logo.full} alt={branding.fullName} />
      {(state.practice || state.settings.sampleData) && <p className="notice"><strong>{state.practice ? 'Practice.' : 'Sample data.'}</strong> These are not real records.</p>}
      {s
        ? <p>Finished {showDate(s.finishedOn)}. {s.payer} was paying, with the plan "{s.planName}".</p>
        : <p>This month was finished before reports were added, so only its payments are listed.</p>}
      <button className="primary" onClick={() => window.print()}>Print or save as PDF</button>
      {s && (
        <div className="rows">
          <Line title="Money in" amount={formatMoney(s.moneyInCents)} />
          <Line title="Living money" amount={formatMoney(s.livingCents + Math.min(0, s.leftCents))} />
          {(s.heldCents ?? 0) > 0 && <Line title="Kept for later paydays" amount={formatMoney(s.heldCents!)} />}
          {(s.noPlaceCents ?? 0) > 0 && <Line title="Set aside, still in checking" amount={formatMoney(s.noPlaceCents!)} />}
          <Line title="Not assigned" amount={formatMoney(Math.max(0, s.leftCents))} />
        </div>
      )}
      <Part title="Paid">
        {payments.length === 0 ? <p>Nothing.</p> : (
          <div className="rows">
            {payments.map((p, i) => <Line key={i} title={p.label} amount={formatMoney(p.amountCents)} detail={describe(p, planned(p))} />)}
            <Total cents={sum(payments.map((p) => p.amountCents))} />
          </div>
        )}
      </Part>
      {moved.map((t) => (
        <Part key={t.accountId} title={`Moved to ${t.accountName}`}>
          <div className="rows">
            {t.lines.map((l) => <Line key={l.fundId} title={l.label} amount={formatMoney(l.cents)} />)}
            <Total cents={t.totalCents} />
          </div>
        </Part>
      ))}
      {later.length > 0 && (
        <Part title="Still to pay on later dates">
          <div className="rows">
            {later.map((i) => <Line key={i.key} title={i.label} amount={formatMoney(Math.max(0, i.plannedCents - paidFor(i.key)))} detail={`${formatMoney(paidFor(i.key))} of ${formatMoney(i.plannedCents)} paid when the session was finished`} />)}
          </div>
        </Part>
      )}
      {having('part').length > 0 && (
        <Part title="Paid in part">
          <div className="rows">
            {having('part').map((i) => <Line key={i.key} title={i.label} amount={formatMoney(i.plannedCents - paidFor(i.key))} detail={`Still owed · ${formatMoney(paidFor(i.key))} of ${formatMoney(i.plannedCents)} paid`} />)}
          </div>
        </Part>
      )}
      {having('skipped').length + notMoved.length > 0 && (
        <Part title="Skipped">
          <div className="rows">
            {having('skipped').map((i) => <Line key={i.key} title={i.label} amount={formatMoney(i.plannedCents)} detail={`Still owed · ${i.reason}`} />)}
            {notMoved.map((t) => <Line key={t.accountId} title={`Move to ${t.accountName}`} amount={formatMoney(t.totalCents)} detail="Not moved this month" />)}
          </div>
        </Part>
      )}
      {having('notPaying').length > 0 && (
        <Part title="Not paying"><div className="rows">{having('notPaying').map((i) => <Line key={i.key} title={i.label} amount={formatMoney(i.plannedCents)} />)}</div></Part>
      )}
      {otherPayments.length > 0 && (
        <Part title={isMonthKey(month) ? `Also paid in ${showSession(month)}` : 'Also paid before the next payday'}>
          <div className="rows">
            {otherPayments.map((p, i) => <Line key={i} title={p.label} amount={formatMoney(p.amountCents)} detail={describe(p)} />)}
            <Total cents={sum(otherPayments.map((p) => p.amountCents))} />
          </div>
          <p className="hint">Outside the bill session, by payment date.</p>
        </Part>
      )}
      {s && s.goals.length > 0 && (
        <Part title={`Savings on ${showDate(s.finishedOn)}`}>
          <div className="card">
            {s.goals.map((g, i) => <Goal key={i} title={g.label} amount={formatMoney(g.balanceCents)} detail={g.goalCents !== null && `goal ${formatMoney(g.goalCents)}`}
              bar={g.goalCents !== null && g.goalCents > 0 && { part: g.balanceCents, whole: g.goalCents }} />)}
          </div>
        </Part>
      )}
      {s && s.cards.length > 0 && (
        <Part title={`Owed on cards on ${showDate(s.finishedOn)}`}>
          <div className="rows">
            {s.cards.map((c, i) => <Line key={i} title={c.name} amount={formatMoney(c.balanceCents)} />)}
            <Total cents={sum(s.cards.map((c) => c.balanceCents))} />
          </div>
        </Part>
      )}
    </Screen>
  );
}
