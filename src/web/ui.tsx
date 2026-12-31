import { createContext, useContext, useId, useState } from 'react';
import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { amountDue, FIRST_DATE, formatMoney, isMonthKey, isMonthly, LAST_DATE, wholeMinimum } from '../money/index.ts';
import type { Bill, Card } from '../money/index.ts';
import type { AppState } from '../server/store.ts';
import { api, ApiError } from './api.ts';
import { branding } from './branding.ts';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';
import { go, setPracticing } from './nav.ts';

type AppContext = { state: AppState; setState: (state: AppState) => void; signedOut: () => void };
export const Context = createContext<AppContext | null>(null);
export const useApp = () => useContext(Context)!;

/** Sends a change, keeps the screen from sending it twice, and shows what went wrong. */
export function useSave() {
  const { setState, signedOut } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) signedOut();
      else if (e instanceof ApiError && e.status === 410) {
        // The practice copy is gone, for example after a server restart.
        setPracticing(false);
        window.location.reload();
      }
      else setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  const save = (method: 'POST' | 'PUT', url: string, body: unknown, then?: string | ((state: AppState) => void)) =>
    run(async () => {
      const state = await api(method, url, body);
      setState(state);
      if (typeof then === 'string') go(then);
      else then?.(state);
    });
  return { busy, error, setError, run, save };
}

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const showDate = (date: string) => dateFormat.format(new Date(`${date}T00:00:00Z`));
/** A session's name: "January 2027", or its payday when there are several a month. */
export const showSession = (key: string) => (isMonthKey(key) ? showMonth(key) : showDate(key));
/** What one session covers, for a sentence: "this month" or "this payday". */
export const period = (state: AppState) => (isMonthly(state.settings.schedule) ? 'month' : 'payday');
export const showMonth = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`));

/** For a bill paid in part: "$200.00 of $900.00 paid". */
export const partPaid = (b: Bill) => b.partPaidCents > 0 && `${formatMoney(b.partPaidCents)} of ${formatMoney(amountDue(b))} paid`;
/** The same for a card's minimum. */
export const minimumPaid = (c: Card) => (c.partPaidCents ?? 0) > 0 && c.balanceCents > 0 && `${formatMoney(c.partPaidCents!)} of the ${formatMoney(wholeMinimum(c))} minimum paid`;
export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Cents as plain editable text, such as "1234.50". */
export const asText = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2));

export function Screen({ title, back, action, wide = false, children }: { title: string; back?: string | undefined; action?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? 'stack wide' : 'stack'}>
      {back !== undefined && <a className="back" href={`#${back}`}><Icon name="back" size={1.25} />Back</a>}
      {action ? <div className="head"><h1>{title}</h1>{action}</div> : <h1>{title}</h1>}
      {children}
    </div>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string | undefined; value: string; onValue: (value: string) => void };
export function Field({ label, hint, onValue, ...input }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
      <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...(input.type === 'date' && { min: FIRST_DATE, max: LAST_DATE })} onChange={(e) => onValue(e.target.value)} {...input} />
    </div>
  );
}
/** What was recorded since a checking balance was entered, less what was moved in. Only shown: the balance someone typed is kept, and sessions work from that. */
export const goneFrom = (state: AppState, a: AppState['accounts'][number]) => {
  const since = state.notInBalance[a.id];
  return since ? since.paidCents + since.movedCents - since.loadedCents : 0;
};

const checkingAccounts = (state: AppState) => state.accounts.filter((a) => a.type === 'checking');
/** With several checking accounts, someone has to say once which one pays the bills. */
export const asksBillAccount = (state: AppState) => state.billsFrom === null && checkingAccounts(state).length > 1;
/** Names the account, only where there is another one to mix it up with. */
export const billsFromHint = (state: AppState) => {
  const account = state.accounts.find((a) => a.id === state.billsFrom);
  return account && checkingAccounts(state).length > 1 ? `This is ${account.name}, the account you usually pay bills from. ` : '';
};

export const MoneyField = (props: FieldProps) => <Field inputMode="decimal" autoComplete="off" placeholder="0.00" {...props} />;

export function TextArea({ label, hint, value, onValue }: { label: string; hint?: string; value: string; onValue: (v: string) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p className="hint">{hint}</p>}
      <textarea id={id} rows={3} value={value} onChange={(e) => onValue(e.target.value)} />
    </div>
  );
}

export function Select({ label, hint, value, onValue, options }: {
  label: string; hint?: string; value: string; onValue: (v: string) => void; options: Array<[string, string]>;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p className="hint">{hint}</p>}
      <select id={id} value={value} onChange={(e) => onValue(e.target.value)}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </div>
  );
}

export function Check({ label, hint, checked, onValue }: { label: string; hint?: string; checked: boolean; onValue: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onValue(e.target.checked)} />
      <span>{label}{hint && <small>{hint}</small>}</span>
    </label>
  );
}

export function Form({ onSubmit, busy, error, action, busyAction = 'Saving…', goBack, children }: {
  onSubmit: () => void; busy: boolean; error: string | null; action: string; busyAction?: string; goBack?: () => void; children: ReactNode;
}) {
  return (
    <form noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>
      {children}
      <Problem text={error} />
      <button className="primary" disabled={busy}>{busy ? busyAction : action}</button>
      {goBack && <button type="button" onClick={goBack}>Go back</button>}
    </form>
  );
}

export const Problem = ({ text }: { text: string | null }) =>
  text ? <p className="problem" role="alert"><strong>Please check:</strong> {text}</p> : null;

/** Ends the sign-in on this device. A bill session in progress is safe: it is saved after every step. */
export function SignOut() {
  const { signedOut } = useApp();
  const { busy, error, run } = useSave();
  return (
    <>
      <button disabled={busy} onClick={() => void run(async () => { await api('POST', '/api/logout', {}); signedOut(); })}><Icon name="signOut" />Sign out</button>
      <Problem text={error} />
    </>
  );
}

export const Notice = ({ children }: { children: ReactNode }) => <div className="notice">{children}</div>;

/** On the form of a bill or card while a session is being paid, because the change counts in it. */
export function SessionOpenNote({ kind, isNew }: { kind: 'bill' | 'card'; isNew: boolean }) {
  const { session } = useApp().state;
  if (!session?.items) return null;
  return (
    <Notice>
      <p><strong>A bill session is open, and changes here count in it right away.</strong> {kind === 'bill' ? 'What this bill needs is kept before anything extra goes to a card.' : 'The suggested payments follow what you enter.'}</p>
      {kind === 'bill' && !isNew && <p>Already paid it? Record the payment first, and leave the due date alone. It moves to the next one by itself.</p>}
      <a href="#/session">Back to the session</a>
    </Notice>
  );
}

/** For the About screen. The logo is never recolored, so dark screens show the white one, which has no tagline. */
export const BigLogo = () => (
  <>
    <img className="logo on-light" src={branding.logo.withTagline} width="743" height="132" alt={`${branding.fullName}. ${branding.tagline}`} />
    <img className="logo on-dark" src={branding.logo.onDark} width="743" height="104" alt={branding.fullName} />
  </>
);

/** Who makes Duewright, centered at the very bottom. Only on the sign-in and About screens. `alwaysDark` is for the sign-in page, where it stands on dark ground in light mode too. */
export const Credit = ({ alwaysDark = false }: { alwaysDark?: boolean }) => (
  <p className="credit">
    {!alwaysDark && <img className="on-light" src={branding.creditLogo.onLight} width="176" height="176" alt="" />}
    <img className={alwaysDark ? undefined : 'on-dark'} src={branding.creditLogo.onDark} width="176" height="176" alt="" />
    <span>{branding.credit}</span>
  </p>
);

/** For a screen with nothing on it yet. Never for overdue bills, shortfalls or errors. */
export const EmptyState = ({ children }: { children: ReactNode }) => (
  <div className="empty">
    <img src={branding.mascot.image} width="636" height="825" alt="" />
    <p>{children}</p>
  </div>
);

/** How far along something is. The amounts are always in the text beside it, so screen readers skip the bar. `plain` is for comparing, where full does not mean done. */
export function Bar({ part, whole, plain }: { part: number; whole: number; plain?: boolean }) {
  const share = whole > 0 ? Math.floor(Math.min(1, Math.max(0, part / whole)) * 100) : 0;
  return <span className={share === 100 && !plain ? 'progress complete' : 'progress'} aria-hidden="true"><span style={{ width: `${share}%` }} /></span>;
}

const shortMonth = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const DateTile = ({ date }: { date: string }) => <span className="date"><span>{shortMonth.format(new Date(`${date}T00:00:00Z`))} </span><span>{Number(date.slice(8))} </span></span>;

export const Chip = ({ icon, children }: { icon: IconName; children: ReactNode }) => <span className="chip"><Icon name={icon} size={1.125} />{children}</span>;

type RowProps = { href: string; title: string; detail?: ReactNode; amount?: string; date?: string; icon?: IconName; chips?: ReactNode; goes?: boolean };
/** One line in a list. `goes` adds an arrow, for rows that lead somewhere else. */
export const Row = ({ href, title, detail, amount, date, icon, chips, goes }: RowProps) => (
  <a className="row" href={`#${href}`}>
    {date && <DateTile date={date} />}
    {icon && <Icon name={icon} />}
    <span className="row-main">
      <span className="row-top"><strong>{title}</strong>{amount && <span className="amount">{amount}</span>}</span>
      {detail && <small>{detail}</small>}
      {chips && <span className="chips">{chips}</span>}
    </span>
    {goes && <Icon name="forward" size={1.25} />}
  </a>
);

/** Money put aside, with how close it is to its goal. */
export function Goal({ href, title, amount, detail, bar }: { href?: string; title: string; amount: string; detail?: ReactNode; bar?: { part: number; whole: number } | false }) {
  const inside = <><span className="row-top"><strong>{title}</strong><span className="amount">{amount}</span></span>{bar && <Bar {...bar} />}{detail && <small>{detail}</small>}</>;
  return href ? <a className="goal" href={`#${href}`}>{inside}</a> : <span className="goal">{inside}</span>;
}

/** Every amount on a form, read together. Returns null after naming the first one that is not clear. */
export function readAmounts<K extends string>(
  texts: Record<K, string>, names: Record<K, string>, parse: (text: string) => number | null, fail: (message: string) => void,
): Record<K, number> | null {
  const result = {} as Record<K, number>;
  for (const key of Object.keys(texts) as K[]) {
    const cents = texts[key].trim() === '' ? 0 : parse(texts[key]);
    if (cents === null || cents < 0) {
      fail(`${names[key]} is not a clear amount. Type it like 45.00.`);
      return null;
    }
    result[key] = cents;
  }
  return result;
}
