import { useState } from 'react';
import { contributionFor, formatMoney, heldFor, parseMoney, reconcile } from '../../money/index.ts';
import type { Fund, FundKind } from '../../money/index.ts';
import type { Account, AccountType, SavingsMove } from '../../server/store.ts';
import { backTo, go } from '../nav.ts';
import { RefillRow } from './Refill.tsx';
import { asksBillAccount, asText, Check, EmptyState, Field, Form, Goal, goneFrom, MoneyField, Notice, Problem, Row, Screen, Select, showDate, useApp, useSave } from '../ui.tsx';

const TYPES: Record<AccountType, string> = { savings: 'Big-bill savings', vault: 'Vault or other savings', checking: 'Checking' };

const ORDER: AccountType[] = ['savings', 'vault', 'checking'];

function AccountCard({ account: a }: { account: Account }) {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  const funds = state.funds.filter((f) => f.accountId === a.id);
  const r = reconcile(state.funds, a.id, a.balanceCents);
  const since = state.notInBalance[a.id];
  const gone = goneFrom(state, a);
  const type = `${TYPES[a.type]}${a.id === state.billsFrom && state.accounts.filter((x) => x.type === 'checking').length > 1 ? ' · usually pays the bills' : ''}`;
  return (
    <section className="card">
      <h2>{a.name}{a.lastFour && ` ··${a.lastFour}`}</h2>
      <p className="figure">{formatMoney(a.balanceCents - gone)}</p>
      {since && (since.paidCents > 0 || since.movedCents > 0 || since.loadedCents > 0)
        ? <>
          <p className="hint">{type} · about what should be left</p>
          <p>You entered {formatMoney(a.balanceCents)} on {showDate(a.balanceOn!)}{since.loadedCents > 0 && `, plus ${formatMoney(since.loadedCents)} moved in from savings`}{since.paidCents + since.movedCents > 0 && `, less ${[
            since.paidCents > 0 && `${formatMoney(since.paidCents)} in payments`, since.movedCents > 0 && `${formatMoney(since.movedCents)} moved to savings`].filter(Boolean).join(' and ')}`}.{a.balanceCents < gone && ' That is more than you entered, so check your bank and enter the real balance.'}</p>
          <p className="hint">Deposits and everyday spending are not in this, so your bank will show something else.</p>
        </>
        : <p className="hint">{type} · {a.balanceOn ? `entered ${showDate(a.balanceOn)}` : 'balance not entered yet'}</p>}
      {funds.length > 0 && !r.matches && (
        <Notice><strong>{formatMoney(Math.abs(r.differenceCents))} {r.differenceCents > 0 ? 'has no label yet.' : 'more is labelled than the account holds.'}</strong> <a href={`#/accounts/${a.id}/balance`}>Fix it</a></Notice>
      )}
      {funds.filter((f) => f.balanceCents > 0 || !state.bills.some((b) => b.id === f.billId && b.endDate)).map((f) => {
        const bill = state.bills.find((b) => b.id === f.billId);
        const c = bill && contributionFor(bill, f, state.nextSession, state.settings.schedule);
        const goal = bill ? bill.expectedCents : f.targetCents;
        return <Goal key={f.id} href={bill ? `/bills/${bill.id}` : `/funds/${f.id}`} title={f.label} amount={formatMoney(f.balanceCents)}
          bar={goal !== null && goal > 0 && { part: f.balanceCents, whole: goal }} detail={[
          goal !== null && `${goal > 0 && f.balanceCents >= goal ? '✓ ' : ''}goal ${formatMoney(goal)}`, bill?.nextDue && `due ${showDate(bill.nextDue)}`, c && `${formatMoney(c.amountCents)} next session`,
        ].filter(Boolean).join(' · ')} />;
      })}
      {state.checkups.filter((c) => c.accountId === a.id).map((c) => (
        <details key={a.id}>
          <summary>Checkup and investment changes</summary>
          <p>{c.lastDone ? `Last checkup ${showDate(c.lastDone)}.` : 'No checkup recorded yet.'} It is due each February and August.</p>
          <p>Investment changes this year: <strong>{c.exchangesThisYear} of 2</strong></p>
          {c.exchangesThisYear >= 2 && <Notice>Both changes for this year are used.</Notice>}
          <Problem text={error} />
          <button disabled={busy} onClick={() => void save('POST', `/api/accounts/${a.id}/events`, { kind: 'checkup' })}>Record a checkup today</button>
          <button disabled={busy} onClick={() => void save('POST', `/api/accounts/${a.id}/events`, { kind: 'exchange' })}>Record an investment change today</button>
        </details>
      ))}
      <div className="buttons">
        <a className="button" href={`#/accounts/${a.id}/balance`}>Enter the real balance</a>
        {a.type === 'checking' && a.id !== state.billsFrom && state.funds.some((f) => f.balanceCents > 0) && <a className="button" href={`#/accounts/${a.id}/load`}>Move money here from savings</a>}
        <a className="quiet" href={`#/accounts/${a.id}`}>Edit this account</a>
      </div>
    </section>
  );
}

export function Savings() {
  const { state } = useApp();
  const accounts = [...state.accounts].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  const half = Math.ceil(accounts.length / 2);
  return (
    <Screen title="Savings and accounts" wide>
      {accounts.length === 0 && <EmptyState>Add the account that holds money for big bills. Then you can save ahead for them.</EmptyState>}
      {asksBillAccount(state) && <section className="card"><BillAccountQuestion /></section>}
      <div className="page-grid">
        {accounts.length > 0 && <div className="stack">{accounts.slice(0, half).map((a) => <AccountCard key={a.id} account={a} />)}</div>}
        <div className="stack">
          {accounts.slice(half).map((a) => <AccountCard key={a.id} account={a} />)}
          <RefillRow always />
          {accounts.length > 1 && <div className="rows"><Row href="/transfers" icon="list" title="Transfer history" detail="Money moved between accounts, to compare with your bank" goes /></div>}
          <div className="buttons">
            <a className="button" href="#/accounts/new">Add an account</a>
            {state.accounts.some((a) => a.type !== 'checking') && state.funds.filter((f) => f.kind !== 'bill').length < 3 && (
              <a className="button" href="#/funds/new">Add emergency, unexpected or holiday money</a>
            )}
          </div>
          {state.closedAccounts.length > 0 && <Closed />}
        </div>
      </div>
    </Screen>
  );
}

/** Such as putting savings on a prepaid card. It is not a payment. */
export function LoadAccount({ id }: { id: string }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const funds = state.funds.filter((f) => f.balanceCents > 0);
  const [fundId, setFundId] = useState(funds.length === 1 ? funds[0]!.id : '');
  const [amount, setAmount] = useState('');
  const account = state.accounts.find((a) => a.id === id);
  if (!account) return <Screen title="Account not found" back="/savings"><p>It may be closed.</p></Screen>;
  const nameOf = (accountId: string) => state.accounts.find((a) => a.id === accountId)?.name;
  return (
    <Screen title={`Move money to ${account.name}`} back="/savings">
      <p>This is moving money, not paying a bill. When {account.name} pays a bill, record that bill and choose it under "Paid from".</p>
      <Form busy={busy} error={error} action="I've moved it" onSubmit={() => {
        const cents = parseMoney(amount);
        if (!fundId) return setError('Choose which savings it came from.');
        if (cents === null || cents <= 0) return setError('Enter how much was moved, like 50.00.');
        void save('POST', `/api/accounts/${id}/load`, { fundId, cents }, '/savings');
      }}>
        <Select label="Which savings did it come from?" value={fundId} onValue={setFundId}
          options={[['', 'Choose one'], ...funds.map((f): [string, string] => [f.id, `${nameOf(f.accountId)}: ${f.label}, ${formatMoney(f.balanceCents)} there`])]} />
        <MoneyField label="How much?" value={amount} onValue={setAmount} />
      </Form>
      <p className="hint">Duewright does not move money. Move it at the bank yourself.</p>
    </Screen>
  );
}

/** Asked once, when there are several checking accounts and none is known to pay the bills. */
export function BillAccountQuestion() {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  return (
    <>
      <h2>Which account do you usually pay bills from?</h2>
      <p>You have more than one checking account. Payments are taken off the one you choose, unless you say otherwise for a payment. You can change it later under "Edit this account".</p>
      <Problem text={error} />
      <div className="buttons">
        {state.accounts.filter((a) => a.type === 'checking').map((a) => (
          <button key={a.id} disabled={busy} onClick={() => void save('POST', `/api/accounts/${a.id}/pays-bills`, undefined)}>{a.name}{a.lastFour && ` ··${a.lastFour}`}</button>
        ))}
      </div>
    </>
  );
}

function Closed() {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  return (
    <details>
      <summary>Closed accounts ({state.closedAccounts.length})</summary>
      <Problem text={error} />
      {state.closedAccounts.map((a) => (
        <div key={a.id}>
          <p><strong>{a.name}</strong>, closed {showDate(a.closedOn)}</p>
          <button className="compact" disabled={busy} onClick={() => void save('POST', `/api/accounts/${a.id}/reopen`, undefined)}>Open {a.name} again</button>
        </div>
      ))}
    </details>
  );
}

/** For a changed bank, or an account added by mistake. */
export function CloseAccount({ id }: { id: string }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const old = state.accounts.find((a) => a.id === id);
  const held = heldFor(state.funds, state.bills, id);
  const others = state.accounts.filter((a) => a.id !== id && (held.length === 0 || a.type === 'vault' || (a.type === 'savings' && !held.some((f) => f.kind === 'holiday'))));
  const [target, setTarget] = useState((others.find((a) => a.type === old?.type) ?? others[0])?.id ?? '');
  const [typed, setTyped] = useState<string | null>(null);
  if (!old) return <Screen title="Account not found" back="/savings"><p>It may already be closed.</p></Screen>;
  const to = others.find((a) => a.id === target);
  const text = typed ?? (to ? asText(to.balanceCents + old.balanceCents) : '');
  const asks = held.length > 0 || old.balanceCents > 0;
  const title = `Close ${old.name}?`;
  if (state.session) return <Screen title={title} back={`/accounts/${id}`}><Notice><a href="#/session">Finish or cancel the open bill session</a> first. It has already worked out what goes to each account.</Notice></Screen>;
  return (
    <Screen title={title} back={`/accounts/${id}`}>
      <p>Use this when you have changed banks, or added an account by mistake. Past records are kept, and you can open it again. Nothing happens at the bank.</p>
      {held.length > 0 && (
        <section>
          <h2>What it holds</h2>
          <ul>{held.map((f) => <li key={f.id}>{f.label}, {formatMoney(f.balanceCents)}</li>)}</ul>
        </section>
      )}
      {held.length > 0 && others.length === 0
        ? <Notice>These savings need a new home first. <a href="#/accounts/new">Add {held.some((f) => f.kind === 'holiday') ? 'a vault' : 'the new account'}</a>, then come back here.</Notice>
        : (
          <Form busy={busy} error={error} action="Close this account" onSubmit={() => {
            const cents = parseMoney(text);
            if (asks && to && (cents === null || cents < 0)) return setError('Enter the balance, like 1200.00.');
            void save('POST', `/api/accounts/${id}/close`, asks && to ? { moveTo: to.id, newBalanceCents: cents } : { moveTo: null, newBalanceCents: null }, '/savings');
          }}>
            {asks && others.length > 0 && (
              <Select label="Where did the money go?" value={target} onValue={(v) => { setTarget(v); setTyped(null); }}
                options={[...others.map((a): [string, string] => [a.id, a.name]), ...(held.length === 0 ? [['', 'Somewhere not in Duewright'] as [string, string]] : [])]} />
            )}
            {asks && to && <MoneyField label={`What does ${to.name} hold, with that money in it?`} value={text} onValue={setTyped}
              hint="This adds the two balances in Duewright. If the bank shows something else, enter that." />}
            {asks && to && <Notice>Duewright does not move money. Move it at the bank yourself.</Notice>}
          </Form>
        )}
    </Screen>
  );
}

export function AccountForm({ id }: { id: string | null }) {
  const { state } = useApp();
  const old = state.accounts.find((a) => a.id === id);
  const { busy, error, setError, save } = useSave();
  const [name, setName] = useState(old?.name ?? '');
  const [type, setType] = useState<AccountType>(old?.type ?? 'savings');
  const [lastFour, setLastFour] = useState(old?.lastFour ?? '');
  const [able, setAble] = useState(old?.ableFeatures ?? false);
  const [paysBills, setPaysBills] = useState(false);
  const isOther = type === 'checking' && state.accounts.some((a) => a.id !== id && a.type === 'checking');
  const isBills = id !== null && id === state.billsFrom;
  return (
    <Screen title={old ? `Edit ${old.name}` : 'Add an account'} back={backTo('/savings')}>
      <Form busy={busy} error={error} action="Save this account" onSubmit={() => {
        if (!name.trim()) return setError('Enter a name for this account.');
        if (lastFour && !/^\d{4}$/.test(lastFour)) return setError('Enter only the last four digits.');
        void save(id ? 'PUT' : 'POST', id ? `/api/accounts/${id}` : '/api/accounts',
          { name, type, lastFour: lastFour || null, ableFeatures: type === 'savings' && able, paysBills: isOther && paysBills }, backTo('/savings'));
      }}>
        <Field label="Account name" value={name} onValue={setName} />
        <Select label="What is it for?" value={type} onValue={(v) => setType(v as AccountType)} options={[
          ['savings', 'Saving for big bills'], ['vault', 'A vault or other savings, such as holiday money'], ['checking', 'Checking, or a card you spend from']]} />
        <Field label="Last four digits (optional)" hint="Never enter the full account number." inputMode="numeric" maxLength={4} value={lastFour} onValue={setLastFour} />
        {type === 'savings' && <Check label="This is an ABLE account" hint="Turns on the February and August checkup, and counts the two investment changes allowed each year." checked={able} onValue={setAble} />}
        {isOther && (isBills
          ? <p>You usually pay bills from this account. To change that, edit the other checking account.</p>
          : <Check label="I usually pay bills from this account" hint="New payments start with this one filled in. Only one account can be chosen." checked={paysBills} onValue={setPaysBills} />)}
      </Form>
      {old && <a className="button" href={`#/accounts/${old.id}/close`}>Close this account</a>}
    </Screen>
  );
}

/** Asked when savings are to be held in another account. Duewright never moves money, so it has to know whether someone did. */
export function MoveQuestion({ cents, from, to, value, onValue }: { cents: number; from: string; to: string; value: SavingsMove | ''; onValue: (v: SavingsMove | '') => void }) {
  const { state } = useApp();
  const name = (id: string) => state.accounts.find((a) => a.id === id)?.name ?? 'the old account';
  return (
    <Select label={`Have you moved the ${formatMoney(cents)} from ${name(from)} to ${name(to)}?`} hint="Duewright does not move money. If you have not moved it yet, do that at the bank first, then come back."
      value={value} onValue={(v) => onValue(v as SavingsMove | '')} options={[['', 'Choose an answer'], ['moved', 'Yes, I moved it at the bank'], ['already', `It was in ${name(to)} all along`]]} />
  );
}
export const MOVE_FIRST = 'Say whether the money has been moved.';

const KINDS: Array<[Exclude<FundKind, 'bill'>, string]> = [['emergency', 'Emergency fund'], ['unexpected', 'Unexpected expenses'], ['holiday', 'Holidays and gifts']];

const IN_PLAN = { emergency: 'emergencyCents', unexpected: 'unexpectedCents', holiday: 'holidayCents' } as const;

function RemoveFund({ fund: f }: { fund: Fund }) {
  const { state } = useApp();
  const { busy, error, save } = useSave();
  if (f.kind === 'bill') return null;
  const setting = IN_PLAN[f.kind];
  const plans = state.plans.filter((p) => p.settings[setting] > 0);
  return (
    <details>
      <summary>Remove {f.label}</summary>
      {f.balanceCents > 0 ? <p>It still holds {formatMoney(f.balanceCents)}. Give that to something else first, with "Enter the real balance" on the account.</p> : (
        <>
          <p>For a goal you never used. Nothing happens at the bank, and you can add it again.</p>
          {plans.length > 0 && <Notice>Your plans put money into it each month: {plans.map((p) => `${p.name} ${formatMoney(p.settings[setting])}`).join(', ')}. That becomes $0.00. To save it for something else, raise that amount under <a href="#/plans">Monthly plans</a>.</Notice>}
          <Problem text={error} />
          <button disabled={busy} onClick={() => void save('POST', `/api/funds/${f.id}/remove`, undefined, '/savings')}>Remove it</button>
        </>
      )}
    </details>
  );
}

export function FundForm({ id }: { id: string | null }) {
  const { state } = useApp();
  const old = state.funds.find((f) => f.id === id);
  const { busy, error, setError, save } = useSave();
  const free = KINDS.filter(([k]) => !state.funds.some((f) => f.kind === k));
  const [kind, setKind] = useState<FundKind>(old?.kind ?? free[0]?.[0] ?? 'emergency');
  const [label, setLabel] = useState(old?.label ?? '');
  const [target, setTarget] = useState(asText(old?.targetCents ?? null));
  const [chosen, setChosen] = useState(old?.accountId ?? '');
  const [move, setMove] = useState<SavingsMove | ''>('');
  const holders = state.accounts.filter((a) => a.type === 'vault' || (a.type === 'savings' && kind !== 'holiday'));
  const usual = holders.find((a) => a.type === (kind === 'emergency' ? 'savings' : 'vault')) ?? holders[0];
  const accountId = holders.some((a) => a.id === chosen) ? chosen : usual?.id ?? '';
  const asks = old !== undefined && accountId !== old.accountId && old.balanceCents > 0;
  return (
    <Screen title={old ? `Edit ${old.label}` : 'Add set-aside money'} back="/savings">
      <Form busy={busy} error={error} action="Save" onSubmit={() => {
        const targetCents = target.trim() === '' ? null : parseMoney(target);
        if (target.trim() !== '' && (targetCents === null || targetCents < 0)) return setError('Enter the goal like 1000.00, or leave it empty.');
        if (!accountId) return setError('Add a vault account first. Holiday and gift money is kept apart from big-bill savings.');
        if (asks && !move) return setError(MOVE_FIRST);
        const body = { ...(asks && { savingsMove: move }), label: label.trim() || KINDS.find(([k]) => k === kind)![1], accountId, targetCents };
        void save(old ? 'PUT' : 'POST', old ? `/api/funds/${old.id}` : '/api/funds', old ? body : { kind, ...body }, '/savings');
      }}>
        {!old && <Select label="What is it?" value={kind} onValue={(v) => setKind(v as FundKind)} options={free} />}
        <Field label="Name (optional)" placeholder={KINDS.find(([k]) => k === kind)?.[1]} value={label} onValue={setLabel} />
        {holders.length > 0
          ? <Select label="Where is it held?" value={accountId} onValue={setChosen} options={holders.map((a) => [a.id, a.name])} />
          : <Notice>You need a vault account for this. <a href="#/accounts/new">Add one</a>.</Notice>}
        {asks && <MoveQuestion cents={old.balanceCents} from={old.accountId} to={accountId} value={move} onValue={setMove} />}
        <MoneyField label="Goal (optional)" value={target} onValue={setTarget} />
      </Form>
      {old && <RemoveFund fund={old} />}
    </Screen>
  );
}

export function BalanceForm({ id }: { id: string }) {
  const { state } = useApp();
  const account = state.accounts.find((a) => a.id === id);
  if (!account) return <Screen title="Account not found" back="/savings"><p>It may have been removed.</p></Screen>;
  return <Screen title={`Balance of ${account.name}`} back="/savings"><BalanceEditor account={account} action="Save" onSaved={() => go('/savings')} /></Screen>;
}

/** Payments and savings transfers to tick off once the bank shows them. */
export function LeftChecking({ accountId, ticked, onTicked }: { accountId: string | null; ticked: string[]; onTicked: (ids: string[]) => void }) {
  const uncleared = useApp().state.uncleared.filter((u) => u.accountId === accountId);
  const all = ticked.length === uncleared.length;
  return (
    <>
      <button type="button" onClick={() => onTicked(all ? [] : uncleared.map((u) => u.id))}>{all ? 'Untick all' : 'All of them have'}</button>
      {uncleared.map((u) => (
        <Check key={u.id} label={`${u.label}, ${formatMoney(u.cents)}`} hint={`${u.kind === 'transfer' ? 'Moved' : 'Paid'} ${showDate(u.paidOn)}`} checked={ticked.includes(u.id)}
          onValue={(on) => onTicked(on ? [...ticked, u.id] : ticked.filter((x) => x !== u.id))} />
      ))}
    </>
  );
}

/** Enter the real balance, and say what every part of it is for. */
export function BalanceEditor({ account, action, onSaved }: { account: Account; action: string; onSaved: () => void }) {
  const { state } = useApp();
  const { id } = account;
  const { busy, error, setError, save } = useSave();
  const funds = state.funds.filter((f) => f.accountId === id && (f.balanceCents > 0 || !state.bills.some((b) => b.id === f.billId && b.endDate)));
  const [real, setReal] = useState(asText(account.balanceOn ? account.balanceCents : null));
  const [ticked, setTicked] = useState<string[]>([]);
  const asksCleared = state.uncleared.some((u) => u.accountId === id);
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(funds.map((f) => [f.id, asText(f.balanceCents)])));
  const realCents = parseMoney(real);
  const after = funds.map((f) => ({ ...f, typed: texts[f.id]!.trim() === '' ? 0 : parseMoney(texts[f.id]!) }));
  const allClear = after.every((f) => f.typed !== null && f.typed >= 0);
  const left = realCents !== null && allClear ? realCents - after.reduce((n, f) => n + f.typed!, 0) : null;
  return (
      <Form busy={busy} error={error} action={action} onSubmit={() => {
        if (realCents === null) return setError('Enter the balance the account shows, like 1200.00.');
        if (!allClear) return setError('One of the amounts is not clear. Type it like 45.00.');
        if (funds.length && left !== 0) return setError('The parts must add up to the real balance first.');
        void save('PUT', `/api/accounts/${id}/balance`, {
          realCents, changes: Object.fromEntries(after.filter((f) => f.typed !== f.balanceCents).map((f) => [f.id, f.typed! - f.balanceCents])),
          ...(asksCleared && { clearedIds: ticked }),
        }, onSaved);
      }}>
        <MoneyField label="What does the account show right now?" value={real} onValue={setReal} />
        {asksCleared && (
          <fieldset>
            <legend>What has left the account?</legend>
            <p className="hint">Look at the bank's list. Anything you leave unticked is kept back.</p>
            <LeftChecking accountId={id} ticked={ticked} onTicked={setTicked} />
          </fieldset>
        )}
        {funds.length > 0 && (
          <fieldset>
            <legend>What is it for?</legend>
            {funds.map((f) => <MoneyField key={f.id} label={f.label} value={texts[f.id]!} onValue={(v) => setTexts((t) => ({ ...t, [f.id]: v }))} />)}
          </fieldset>
        )}
        {funds.length > 0 && left !== null && (
          <p role="status" className={left === 0 ? 'good' : 'notice'}>
            {left === 0 ? '✓ The parts add up to the real balance.'
              : left > 0 ? `${formatMoney(left)} still needs a place. Add it to one of the parts.` : `The parts are ${formatMoney(-left)} more than the account holds. Lower one of them.`}
          </p>
        )}
      </Form>
  );
}
