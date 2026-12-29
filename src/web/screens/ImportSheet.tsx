import { useState } from 'react';
import { COLUMNS, readSheet, unusedColumns } from '../../import/sheet.ts';
import type { SheetBill, SheetRow } from '../../import/sheet.ts';
import { dayOf, DEFAULT_LEAD_DAYS, formatMoney } from '../../money/index.ts';
import type { BillInput } from '../../server/store.ts';
import { backTo } from '../nav.ts';
import { Check, count, Notice, Problem, Screen, Select, showDate, useApp, useSave } from '../ui.tsx';

const often = ({ everyMonths: n, everyWeeks }: SheetBill) => (everyWeeks ? (everyWeeks === 1 ? 'every week' : 'every two weeks') : n === null ? 'one time' : n === 1 ? 'every month' : n === 12 ? 'once a year' : `every ${n} months`);
const IMPORTANCE = { survival: 'must be paid first', required: 'required', flexible: 'flexible' };

const columns = Object.values(COLUMNS);

/** Spreadsheets on Windows may not save as UTF-8, which would spoil accented letters. */
async function textOf(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function ImportSheet() {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const back = backTo('/settings');
  const [rows, setRows] = useState<SheetRow[] | null>(null);
  const [unused, setUnused] = useState<string[]>([]);
  const [off, setOff] = useState<number[]>([]);
  const holders = state.accounts.filter((a) => a.type !== 'checking');
  const [heldIn, setHeldIn] = useState((holders.find((a) => a.type === 'savings') ?? holders[0])?.id ?? '');
  const known = new Set(state.bills.filter((b) => b.endDate === null).map((b) => b.name.toLowerCase()));
  const good = (rows ?? []).filter((r): r is SheetRow & { bill: SheetBill } => r.bill !== null);
  const fresh = good.filter((r) => !known.has(r.name.toLowerCase()));
  const already = good.length - fresh.length;
  const bad = (rows ?? []).filter((r) => r.bill === null);
  const chosen = fresh.filter((r) => !off.includes(r.line));
  const wantsSaving = chosen.some((r) => r.bill.saveAhead);

  if (!rows) {
    return (
      <Screen title="Add bills from a spreadsheet" back={back}>
        <ol>
          <li><a href="/duewright-bills-template.csv" download>Download the template</a> and open it in Excel, Google Sheets or LibreOffice.</li>
          <li>Put one bill on each row, under the column titles.</li>
          <li>Save it as a CSV file, then choose it here.</li>
        </ol>
        <section className="card">
          <h2>The first row must have these titles</h2>
          <ul>{columns.filter((c) => c.needed).map((c) => <li key={c.titles[0]}><strong>{c.titles[0]}</strong>. {c.holds}.</li>)}</ul>
          <details>
            <summary>Titles you can add</summary>
            <ul>{columns.filter((c) => !c.needed).map((c) => <li key={c.titles[0]}><strong>{c.titles[0]}</strong>. {c.holds}.</li>)}</ul>
            <p className="hint">The order does not matter. Other columns are left out.</p>
          </details>
        </section>
        <p>Nothing is saved until you have checked it on the next screen. You can do this more than once. Bills you already have are left alone.</p>
        <div className="field">
          <label>Your CSV file
            <input type="file" accept=".csv,text/csv" onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setError(null);
              try {
                const text = await textOf(file);
                setRows(readSheet(text));
                setUnused(unusedColumns(text));
                setOff([]);
                window.scrollTo(0, 0);
              } catch (problem) {
                setError(problem instanceof Error ? problem.message : 'That file could not be read.');
              }
            }} />
          </label>
        </div>
        <Problem text={error} />
        <p className="hint">Credit cards are not part of this. <a href="#/cards/new">Add those here</a>.</p>
      </Screen>
    );
  }
  function commit() {
    const bills = chosen.map(({ bill }): BillInput => {
      const saveAhead = bill.saveAhead && heldIn !== '';
      return {
        ...bill, category: null, dueDay: dayOf(bill.nextDue), amountIsEstimate: true, balanceCents: null, paidFrom: 'checking', saveAhead,
        heldIn: saveAhead ? heldIn : null, leadDays: bill.everyWeeks ? [...DEFAULT_LEAD_DAYS.weekly] : bill.everyMonths === 1 ? state.settings.leadDays.monthly : state.settings.leadDays.other, consequence: null,
      };
    });
    void save('POST', '/api/import/bills', { bills }, '/bills');
  }
  return (
    <Screen title="Check before adding" back={back}>
      {bad.length > 0 && (
        <div className="problem">
          <strong>{count(bad.length, 'row')} cannot be added.</strong> Fix {bad.length > 1 ? 'them' : 'it'} in the spreadsheet and choose the file again, or carry on without.
          <ul>{bad.map((r) => <li key={r.line}>Line {r.line}{r.name && `, ${r.name}`}: {r.problems.join(' ')}</li>)}</ul>
        </div>
      )}
      {unused.length > 0 && <Notice><strong>Not used from your file:</strong> {unused.join(', ')}. Duewright does not know {unused.length > 1 ? 'these column titles' : 'this column title'}.</Notice>}
      {already > 0 && <Notice>{count(already, 'bill')} in the file {already > 1 ? 'are' : 'is'} already here and will not be added again.</Notice>}
      {fresh.length === 0 && <p>There is nothing new to add.</p>}
      {fresh.map((r) => (
        <Check key={r.line} label={`${r.name}, ${formatMoney(r.bill.expectedCents)}`} checked={!off.includes(r.line)}
          onValue={(on) => setOff((x) => (on ? x.filter((l) => l !== r.line) : [...x, r.line]))}
          hint={[`due ${showDate(r.bill.nextDue)}${r.bill.nextDue < state.today ? ' ⚠ this date has passed' : ''}`, often(r.bill), IMPORTANCE[r.bill.priority],
            r.bill.saveAhead && 'save ahead', r.bill.autopay && 'autopay'].filter(Boolean).join(' · ')} />
      ))}
      {wantsSaving && (holders.length > 0
        ? <Select label="Where is money saved for big bills?" value={heldIn} onValue={setHeldIn} options={holders.map((a) => [a.id, a.name])} />
        : <Notice>Some of these ask to save ahead, but there is no savings account yet. They will be added without it. To keep it, <a href="#/accounts/new">add the account first</a>.</Notice>)}
      <Problem text={error} />
      {chosen.length > 0 && <button className="primary" disabled={busy} onClick={commit}>{busy ? 'Adding…' : `Add ${count(chosen.length, 'bill')}`}</button>}
      <button disabled={busy} onClick={() => setRows(null)}>Choose another file</button>
    </Screen>
  );
}
