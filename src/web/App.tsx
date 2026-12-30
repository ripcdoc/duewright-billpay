import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { AppState } from '../server/store.ts';
import { api, ApiError } from './api.ts';
import { More, Logo, SideMenu, Tabs, Version } from './Nav.tsx';
import { BillForm, Bills, NotPayingForm, RetireBill } from './screens/Bills.tsx';
import { CalendarFeed } from './screens/Calendar.tsx';
import { CardForm, Cards } from './screens/Cards.tsx';
import { CompareMonths } from './screens/Compare.tsx';
import { EmailReminders } from './screens/Email.tsx';
import { Handover } from './screens/Handover.tsx';
import { Help } from './screens/Help.tsx';
import { Home } from './screens/Home.tsx';
import { Import } from './screens/Import.tsx';
import { ImportSheet } from './screens/ImportSheet.tsx';
import { Notes } from './screens/Notes.tsx';
import { OneOff } from './screens/OneOff.tsx';
import { PayoffScreen } from './screens/Payoff.tsx';
import { PayScreen } from './screens/Pay.tsx';
import { MonthScreen, PlanForm, Plans } from './screens/Plans.tsx';
import { BillHistory, PaymentForm, Payments, YearReport } from './screens/Records.tsx';
import { Refill } from './screens/Refill.tsx';
import { Subscriptions } from './screens/Regular.tsx';
import { DebtItemForm, MoveSavings, Reminders, TaskForm } from './screens/Reminders.tsx';
import { MonthReport } from './screens/Report.tsx';
import { AccountForm, BalanceForm, CloseAccount, LoadAccount, FundForm, Savings } from './screens/Savings.tsx';
import { Done, Session } from './screens/Session.tsx';
import { About, BackupScreen, History, Settings } from './screens/Settings.tsx';
import { CatchUp, ReminderDays, Setup } from './screens/Setup.tsx';
import { SignIn } from './screens/SignIn.tsx';
import { Transfers } from './screens/Transfers.tsx';
import { TwoStep } from './screens/TwoStep.tsx';
import { go, isPracticing, setPracticing } from './nav.ts';
import { Context, Credit, Problem, useApp, useSave } from './ui.tsx';

const currentPath = () => window.location.hash.slice(1) || '/';

function screenFor(path: string): ReactNode {
  const [, area, id, action] = path.split('/');
  switch (area) {
    case 'bills':
      if (!id) return <Bills />;
      if (action === 'retire') return <RetireBill id={id} />;
      return <BillForm id={id === 'new' ? null : id} />;
    case 'not-paying': return <NotPayingForm preselected={id ?? null} />;
    case 'cards': return id ? <CardForm id={id === 'new' ? null : id} /> : <Cards />;
    case 'payoff': return <PayoffScreen />;
    case 'plans':
      return id ? <PlanForm id={id === 'new' ? null : id} copyOf={id === 'new' ? action ?? null : null} /> : <Plans />;
    case 'month': return <MonthScreen />;
    case 'savings': return <Savings />;
    case 'accounts':
      if (action === 'balance') return <BalanceForm id={id!} />;
      if (action === 'load') return <LoadAccount id={id!} />;
      if (action === 'close') return <CloseAccount id={id!} />;
      return <AccountForm id={id === 'new' ? null : id!} />;
    case 'funds': return <FundForm id={id === 'new' ? null : id!} />;
    case 'refill': return <Refill />;
    case 'transfers': return <Transfers />;
    case 'notes': return <Notes key={path} kind={id ?? ''} id={action ?? ''} />;
    case 'settings': return <Settings />;
    case 'two-step': return <TwoStep />;
    case 'backup': return <BackupScreen />;
    case 'import': return <Import />;
    case 'import-bills': return <ImportSheet />;
    case 'session': return <Session />;
    case 'done': return <Done />;
    case 'pay': return <PayScreen kind={id ?? ''} id={action ?? ''} />;
    case 'one-off': return <OneOff />;
    case 'setup': return <Setup />;
    case 'reminder-days': return <ReminderDays />;
    case 'catch-up': return <CatchUp />;
    case 'reminders': return <Reminders />;
    case 'tasks': return <TaskForm id={id === 'new' ? null : id ?? null} />;
    case 'debt-item': return <DebtItemForm billId={id ?? ''} />;
    case 'move': return <MoveSavings from={id ?? ''} to={action ?? ''} />;
    case 'payments': return <Payments />;
    case 'payment': return <PaymentForm key={id} id={id ?? ''} />;
    case 'year': return <YearReport key={id} year={id ?? ''} />;
    case 'bill-history': return <BillHistory kind={id ?? ''} id={action ?? ''} />;
    case 'report': return <MonthReport month={id ?? ''} />;
    case 'compare': return <CompareMonths />;
    case 'subscriptions': return <Subscriptions />;
    case 'handover': return <Handover />;
    case 'calendar': return <CalendarFeed />;
    case 'email': return <EmailReminders />;
    case 'more': return <More />;
    case 'history': return <History />;
    case 'about': return <About />;
    case 'help': return <Help page={id ?? null} />;
    default: return <Home />;
  }
}

/** Always in view while the records on screen are not the real ones. */
function Bars() {
  const { state } = useApp();
  const { busy, error, run, save } = useSave();
  const { setState } = useApp();
  const [sure, setSure] = useState(false);
  if (state.practice) {
    return (
      <aside className="bar">
        <p><strong>Practice.</strong> Nothing here changes your real records.</p>
        <button disabled={busy} onClick={() => void run(async () => {
          const real = await api('POST', '/api/practice/stop', {});
          setPracticing(false);
          setState(real);
          go('/');
        })}>Stop practicing</button>
        <Problem text={error} />
      </aside>
    );
  }
  if (!state.settings.sampleData) return null;
  return (
    <aside className="bar">
      <p><strong>Sample data.</strong> These bills and amounts are invented.</p>
      {sure
        ? <><p>This removes every bill, card, account and payment here, including any you added. A backup is made first.</p>
          <button className="danger" disabled={busy} onClick={() => void save('POST', '/api/sample/remove', undefined, '/setup')}>Yes, remove it all</button>
          <button onClick={() => setSure(false)}>Keep it</button></>
        : <button onClick={() => setSure(true)}>Remove the sample data</button>}
      <Problem text={error} />
    </aside>
  );
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [entry, setEntry] = useState<'loading' | 'setup' | 'login'>('loading');
  const [problem, setProblem] = useState<string | null>(null);
  const [path, setPath] = useState(currentPath);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      setState(await api('GET', '/api/state'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 410 && isPracticing()) {
        setPracticing(false);
        return load();
      }
      if (!(e instanceof ApiError) || e.status !== 401) return setProblem(e instanceof Error ? e.message : 'Something went wrong');
      const { needsSetup } = await api<{ needsSetup: boolean }>('GET', '/api/status');
      setEntry(needsSetup ? 'setup' : 'login');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const changed = () => {
      setPath(currentPath());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  // The other person may have changed something while this was in the background.
  const signedIn = state !== null;
  useEffect(() => {
    const refresh = () => {
      if (signedIn && document.visibilityState === 'visible') void api('GET', '/api/state').then(setState, () => {});
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [signedIn]);
  const signedOut = useCallback(() => {
    setPracticing(false);
    setState(null);
    setEntry('login');
  }, []);

  if (problem) return <main className="stack"><Problem text={problem} /><button className="primary" onClick={() => void load()}>Try again</button></main>;
  if (!state && entry === 'loading') return <main><p>One moment…</p></main>;
  if (!state) return <SignIn isSetup={entry === 'setup'} onDone={(s) => { if (entry === 'setup') go('/setup'); setState(s); }} />;
  // Nothing to wander off to while a bill session is being worked through.
  const inSession = path === '/session' && state.session !== null;
  return (
    <Context value={{ state, setState, signedOut }}>
      <div className={inSession ? 'app' : 'app with-menu'}>
        {!inSession && <SideMenu path={path} />}
        <div className="page">
          <header className="top"><Logo /></header>
          <Bars />
          <main key={path}>{screenFor(path)}</main>
          {!inSession && <footer><Version /></footer>}
          {path === '/about' && <Credit />}
          {!inSession && <Tabs path={path} />}
        </div>
      </div>
    </Context>
  );
}
