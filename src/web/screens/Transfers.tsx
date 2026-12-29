import { Fragment, useEffect, useState } from 'react';
import { formatMoney } from '../../money/index.ts';
import type { Transfer } from '../../server/store.ts';
import { api } from '../api.ts';
import { downloadCsv } from '../csv.ts';
import { Check, EmptyState, Problem, Screen, Select, showDate, showMonth, useApp, useSave } from '../ui.tsx';
import { NotReal } from './Records.tsx';
import { Line } from './Report.tsx';

const from = (t: Transfer) => t.from ?? 'Checking';
const to = (t: Transfer) => (t.paid ? 'Paid out' : t.to ?? 'Checking');

/** Money that moved between accounts, to compare with what the bank shows. */
export function Transfers() {
  const { state } = useApp();
  const { run, busy, error, save } = useSave();
  const [rows, setRows] = useState<Transfer[] | null>(null);
  const [account, setAccount] = useState('');
  // Loads once, when the screen opens.
  useEffect(() => { void run(async () => setRows(await api<Transfer[]>('GET', '/api/transfers'))); }, []);
  const shown = (rows ?? []).filter((t) => !account || t.fromId === account || t.toId === account);
  const months = [...new Set(shown.map((t) => t.movedOn.slice(0, 7)))];
  const names = [...state.accounts, ...state.closedAccounts].filter((a) => rows?.some((t) => t.fromId === a.id || t.toId === a.id));
  /** For one account, whether the money came in or went out. */
  const amount = (t: Transfer) => (!account ? formatMoney(t.cents) : t.toId === account ? `+${formatMoney(t.cents)}` : `−${formatMoney(t.cents)}`);
  const where = (t: Transfer) => (t.paid ? `Paid from ${from(t)}` : `${from(t)} to ${to(t)}`);
  return (
    <Screen title="Transfer history" back="/savings">
      <NotReal />
      <p>Money you told Duewright you moved between accounts, and bills paid from savings. Compare it with your bank. Payments from checking are under <a href="#/payments">Payments</a>.</p>
      <Problem text={error} />
      {rows?.length === 0 && <EmptyState>Nothing has moved yet. This list fills up as you save in a session or move savings. Transfers from before version 0.17 are only under More, History.</EmptyState>}
      {rows !== null && rows.length > 0 && (
        <>
          <Select label="Which account?" value={account} onValue={setAccount} options={[['', 'All accounts'], ...names.map((a): [string, string] => [a.id, a.name])]} />
          {months.map((m) => (
            <section key={m}>
              <h2>{showMonth(m)}</h2>
              <div className="rows">{shown.filter((t) => t.movedOn.startsWith(m)).map((t) => (
                <Fragment key={t.id}>
                  <Line title={where(t)} amount={amount(t)} detail={`${t.reason} · ${showDate(t.movedOn)}, ${t.movedBy}`} />
                  {t.cleared !== null && <Check label="It has left checking" checked={t.cleared === 1} onValue={(cleared) => {
                    if (busy) return;
                    void save('POST', '/api/payments/cleared', { ids: [t.id], cleared }, () => setRows((r) => r!.map((x) => (x.id === t.id ? { ...x, cleared: Number(cleared) } : x))));
                  }} />}
                </Fragment>
              ))}</div>
            </section>
          ))}
          <button onClick={() => downloadCsv(`duewright-transfers-${state.today}.csv`, [
            ['Date', 'From', 'To', 'Amount', 'What for', 'Who'], ...shown.map((t) => [t.movedOn, from(t), to(t), t.cents / 100, t.reason, t.movedBy]),
          ])}>Save as a spreadsheet</button>
        </>
      )}
    </Screen>
  );
}
