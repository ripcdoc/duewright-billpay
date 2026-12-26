import { useState } from 'react';
import type { ImportProposal } from '../../import/legacy.ts';
import { formatMoney, dayOf, parseMoney } from '../../money/index.ts';
import type { Priority } from '../../money/index.ts';
import { api } from '../api.ts';
import { asText, Check, count, Field, MoneyField, Notice, Problem, Screen, Select, useApp, useSave } from '../ui.tsx';

type Choice = { include: boolean; nextDue: string; expected: string; priority: Priority };

function FilePick({ label, hint, onData, onError }: { label: string; hint: string; onData: (data: unknown) => void; onError: (m: string) => void }) {
  return (
    <div className="field">
      <label>{label}
        <span className="hint">{hint}</span>
        <input type="file" accept="application/json,.json" onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return onData(null);
          try {
            onData(JSON.parse(await file.text()));
          } catch {
            onData(null);
            onError(`"${file.name}" could not be read.`);
          }
        }} />
      </label>
    </div>
  );
}

export function Import() {
  const { state } = useApp();
  const { busy, error, setError, run, save } = useSave();
  const [legacy, setLegacy] = useState<unknown>(null);
  const [billList, setBillList] = useState<unknown>(null);
  const [proposal, setProposal] = useState<ImportProposal | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const set = (key: string, change: Partial<Choice>) => setChoices((c) => ({ ...c, [key]: { ...c[key]!, ...change } }));

  if (state.settings.legacyImported) return <Screen title="Import from the old app" back="/settings"><p>✓ The old app has been imported.</p></Screen>;
  if (!proposal) {
    return (
      <Screen title="Import from the old app" back="/settings">
        <p>Nothing is saved until you have checked it on the next screen.</p>
        <FilePick label="The old app's backup file" hint="In the old app: Reports, then Save a full backup." onData={setLegacy} onError={setError} />
        <FilePick label="The bill list file" hint="Holds the bills that were built into the old app." onData={setBillList} onError={setError} />
        <Problem text={error} />
        <button className="primary" disabled={busy || !legacy} onClick={() => void run(async () => {
          const p = await api<ImportProposal>('POST', '/api/import/preview', { legacy, billList });
          setChoices(Object.fromEntries(p.bills.map((b) => [b.key, { include: true, nextDue: b.nextDue, expected: asText(b.expectedCents), priority: b.priority }])));
          setProposal(p);
          window.scrollTo(0, 0);
        })}>Show me what is in it</button>
      </Screen>
    );
  }

  function commit() {
    const result: Record<string, object> = {};
    for (const b of proposal!.bills) {
      const c = choices[b.key]!;
      const expectedCents = parseMoney(c.expected);
      if (c.include && (expectedCents === null || expectedCents < 0)) return setError(`The amount for ${b.name} is not clear. Type it like 45.00.`);
      if (c.include && !c.nextDue) return setError(`Enter the next due date for ${b.name}.`);
      // Keep a usual day such as the 31st unless the date was changed.
      const dueDay = c.nextDue === b.nextDue ? b.dueDay : dayOf(c.nextDue || b.nextDue);
      result[b.key] = { include: c.include, nextDue: c.nextDue || b.nextDue, dueDay, expectedCents: expectedCents ?? 0, priority: c.priority };
    }
    void save('POST', '/api/import/commit', { legacy, billList, choices: result }, '/bills');
  }
  const toCheck = proposal.bills.filter((b) => b.dayUnknown).length;
  const payments = proposal.sessions.reduce((n, s) => n + s.payments.length, 0);
  return (
    <Screen title="Check before importing" back="/settings">
      <p>This will bring in:</p>
      <ul>
        <li>{count(proposal.bills.length, 'bill')} and {count(proposal.cards.length, 'card')}</li>
        <li>{count(payments, 'past payment')} in {count(proposal.sessions.length, 'session')}</li>
        <li>{formatMoney(proposal.bills.reduce((n, b) => n + b.savedCents, proposal.emergencyCents))} in savings, {formatMoney(proposal.emergencyCents)} of it for emergencies</li>
        <li>{proposal.audit.length} earlier changes, for History</li>
      </ul>
      {proposal.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
      {toCheck > 0 && <Notice><strong>Check the due dates marked below.</strong> The old app did not know the exact day for {toCheck} of these bills.</Notice>}
      {proposal.bills.map((b) => {
        const c = choices[b.key]!;
        return (
          <section key={b.key} className="card">
            <Check label={b.name} checked={c.include} onValue={(include) => set(b.key, { include })}
              hint={[b.everyMonths === 1 ? 'every month' : b.everyMonths ? `every ${b.everyMonths} months` : 'one time', b.saveAhead && `${formatMoney(b.savedCents)} saved`].filter(Boolean).join(' · ')} />
            {c.include
              ? <>
                <Field label="Next due date" hint={b.dayUnknown ? '⚠ Please check this date.' : undefined} type="date" value={c.nextDue} onValue={(nextDue) => set(b.key, { nextDue })} />
                <MoneyField label="Expected amount" value={c.expected} onValue={(expected) => set(b.key, { expected })} />
                <Select label="How important is it?" value={c.priority} onValue={(v) => set(b.key, { priority: v as Priority })}
                  options={[['survival', 'Must be paid first'], ['required', 'Required'], ['flexible', 'Flexible']]} />
              </>
              : b.savedCents > 0 && <p className="hint">The {formatMoney(b.savedCents)} saved for it will go to the emergency fund.</p>}
          </section>
        );
      })}
      <Problem text={error} />
      <button className="primary" disabled={busy} onClick={commit}>{busy ? 'Importing…' : 'Import all of this'}</button>
      <button disabled={busy} onClick={() => setProposal(null)}>Go back</button>
    </Screen>
  );
}
