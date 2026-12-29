import { useState } from 'react';
import type { ReactNode } from 'react';
import { activeCardDue, activeDue, amountDue, cardMinimum, describePaydays, formatMoney, isMonthly, owedFor } from '../../money/index.ts';
import type { BillRecord, CardRecord } from '../../server/store.ts';
import { branding } from '../branding.ts';
import { Form, goneFrom, Notice, partPaid, Screen, showDate, TextArea, useApp, useSave } from '../ui.tsx';
import { describeChoice, often } from './Bills.tsx';
import { NotReal, useTitle } from './Records.tsx';

const Entry = ({ title, amount, lines }: { title: string; amount?: string; lines: ReactNode[] }) => (
  <div className="row"><span className="row-main">
    <span className="row-top"><strong>{title}</strong>{amount && <span className="amount">{amount}</span>}</span>
    {lines.filter(Boolean).map((l, i) => <small key={i} className="notes">{l}</small>)}
  </span></div>
);
const contact = (x: { website: string | null; phone: string | null }) => [x.website && `Website: ${x.website}`, x.phone && `Phone: ${x.phone}`];
const four = (x: { lastFour: string | null }) => (x.lastFour ? `, ending ${x.lastFour}` : '');

function NoteForm() {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  const [note, setNote] = useState(state.settings.handoverNote ?? '');
  const [saved, setSaved] = useState(false);
  return (
    <details className="no-print">
      <summary>{state.settings.handoverNote ? 'Change your note' : 'Add a note for them'}</summary>
      <Form busy={busy} error={error} action="Save this note" onSubmit={() => void save('PUT', '/api/handover-note', { note: note.trim() || null }, () => setSaved(true))}>
        <TextArea label="What else should they know?" hint="For example: who to call first, where the will and insurance papers are, and where the password manager's emergency sheet is kept. Never write a password here."
          value={note} onValue={(v) => { setNote(v); setSaved(false); }} />
      </Form>
      <p role="status">{saved && '✓ Saved.'}</p>
    </details>
  );
}

/** One page that lets someone else take over the bills. */
export function Handover() {
  const { state } = useApp();
  const { today, settings, accounts, funds } = state;
  useTitle('If something happens to me');
  const bills = state.bills.filter((b) => b.endDate === null && (b.nextDue !== null || b.balanceCents !== null));
  const cards = state.cards.filter((c) => c.endDate === null);
  const isQuiet = (x: BillRecord | CardRecord) => x.notPaying !== null && x.notPaying.mode !== 'part';
  const paying = bills.filter((b) => !isQuiet(b)).sort((a, b) => ((activeDue(a) ?? '9') < (activeDue(b) ?? '9') ? -1 : 1));
  const quiet = [...bills, ...cards].filter(isQuiet);
  const groups: Array<[string, BillRecord[]]> = [
    ['Pay these first', paying.filter((b) => b.priority === 'survival')], ['Also required', paying.filter((b) => b.priority === 'required')],
    ['Can wait or be cancelled', paying.filter((b) => b.priority === 'flexible')],
  ];
  const heldFor = (b: BillRecord) => {
    const fund = funds.find((f) => f.billId === b.id && f.balanceCents > 0);
    return fund && `${formatMoney(fund.balanceCents)} is saved for it in ${accounts.find((a) => a.id === fund.accountId)?.name}`;
  };
  /** The newest three, which is enough to know where things stand. */
  const dated = (key: string) => state.billNotes.filter((n) => n.key === key).slice(0, 3).map((n) => `${showDate(n.notedOn)}: ${n.note}`);
  const deadlines = state.debtItems.filter((d) => !d.done);
  return (
    <Screen title="If something happens to me">
      <img className="logo print-only" src={branding.logo.full} alt={branding.fullName} />
      <NotReal />
      <div className="no-print stack">
        <p>One page for someone who has to take over the bills. Print it, keep it with your important papers, and print it again when things change.</p>
        <button className="primary" onClick={() => window.print()}>Print or save as PDF</button>
        <Notice>It lists your bills and balances, so keep it somewhere private. It has no passwords and no full account numbers.</Notice>
      </div>
      <NoteForm />
      <p>Made on {showDate(today)}. Amounts and dates were right that day.</p>
      {settings.handoverNote && <section><h2>Read this first</h2><p className="card notes">{settings.handoverNote}</p></section>}
      <section>
        <h2>How it works</h2>
        <p>{isMonthly(settings.schedule) ? `Bills are paid once a month, around day ${settings.billDay}.` : `Bills are paid on each payday, ${describePaydays(settings.schedule)}. Each bill is paid on the last payday before it is due.`} Nothing is paid by Duewright itself. Each bill is paid on the company's own website or by phone, unless it says autopay.</p>
      </section>
      {groups.filter(([, list]) => list.length).map(([title, list]) => (
        <section key={title}>
          <h2>{title}</h2>
          <div className="rows">{list.map((b) => {
            const due = activeDue(b);
            return <Entry key={b.id} title={b.name} amount={formatMoney(due ? owedFor(b) : b.balanceCents ?? amountDue(b))} lines={[
              [due ? `${often(b)}, next due ${showDate(due)}` : 'A debt with no due date', due && b.balanceCents !== null && `${formatMoney(b.balanceCents)} still owed in all`].filter(Boolean).join('. '),
              partPaid(b) && `${partPaid(b)}. The amount shown is the rest.`,
              b.autopay ? 'Paid by autopay. Check that it goes through.' : 'Paid by hand.',
              b.paidFrom === 'savings' ? 'Paid from savings.' : b.paidFrom === 'other' && 'Not paid from checking.', heldFor(b),
              b.consequence === 'shutoff' ? 'The service could be shut off if it is not paid.' : b.consequence === 'taxClaim' && 'Unpaid, it can lead to a claim on the home.',
              ...contact(b), b.notes && `Notes: ${b.notes}`, ...dated(`bill:${b.id}`),
            ]} />;
          })}</div>
        </section>
      ))}
      {cards.some((c) => !isQuiet(c)) && (
        <section>
          <h2>Credit cards</h2>
          <div className="rows">{cards.filter((c) => !isQuiet(c)).map((c) => {
            const due = activeCardDue(c);
            return <Entry key={c.id} title={`${c.name}${four(c)}`} amount={`${formatMoney(c.balanceCents)} owed`} lines={[
              `Minimum ${formatMoney(cardMinimum(c))}${due ? `, next due ${showDate(due)}` : ''}`, ...contact(c), ...dated(`card:${c.id}`)]} />;
          })}</div>
        </section>
      )}
      {accounts.length > 0 && (
        <section>
          <h2>Where the money is</h2>
          <div className="rows">{accounts.map((a) => <Entry key={a.id} title={`${a.name}${four(a)}`} {...(a.balanceOn && { amount: formatMoney(a.balanceCents - goneFrom(state, a)) })} lines={[
            a.balanceOn ? `Balance entered ${showDate(a.balanceOn)}${goneFrom(state, a) !== 0 ? ', with payments and transfers since counted' : ''}` : 'Balance not entered',
            ...funds.filter((f) => f.accountId === a.id && f.balanceCents > 0).map((f) => `${formatMoney(f.balanceCents)} for ${f.label}`)]} />)}</div>
        </section>
      )}
      {state.tasks.some((t) => t.nextDue) && (
        <section><h2>Yearly jobs</h2><div className="rows">{state.tasks.filter((t) => t.nextDue).map((t) => <Entry key={t.id} title={t.name} lines={[`Next ${showDate(t.nextDue!)}`, t.notes]} />)}</div></section>
      )}
      {deadlines.length > 0 && (
        <section><h2>Letters with a deadline</h2><div className="rows">{deadlines.map((d) => <Entry key={d.id} title={bills.find((b) => b.id === d.billId)?.name ?? d.title} lines={[`${d.title}, ${showDate(d.deadline)}`, d.notes]} />)}</div></section>
      )}
      {quiet.length > 0 && (
        <section><h2>Not being paid, on purpose</h2><div className="rows">{quiet.map((x) => <Entry key={x.id} title={x.name} {...(x.balanceCents !== null && { amount: `${formatMoney(x.balanceCents)} owed` })} lines={[describeChoice(x.notPaying!), ...contact(x), ...dated(`${'priority' in x ? 'bill' : 'card'}:${x.id}`)]} />)}</div></section>
      )}
    </Screen>
  );
}
