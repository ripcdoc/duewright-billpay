import { useEffect, useRef, useState } from 'react';
import { isMonthly, parseMoney } from '../../money/index.ts';
import type { SelfUpdate } from '../../server/self-update.ts';
import { api } from '../api.ts';
import { branding } from '../branding.ts';
import { download } from '../csv.ts';
import { backTo } from '../nav.ts';
import { readTheme, saveTheme } from '../theme.ts';
import type { Theme } from '../theme.ts';
import { asText, BigLogo, count, Field, Form, MoneyField, Notice, Problem, Row, Screen, Select, SignOut, useApp, useSave } from '../ui.tsx';

export const showTime = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function Settings() {
  const { state } = useApp();
  const { settings } = state;
  const main = useSave();
  const person = useSave();
  const password = useSave();
  const [billDay, setBillDay] = useState(String(settings.billDay));
  const { schedule } = settings;
  const [often, setOften] = useState(isMonthly(schedule) ? 'month' : 'days' in schedule ? 'twice' : String(schedule.everyWeeks));
  const [days, setDays] = useState<[string, string]>(!isMonthly(schedule) && 'days' in schedule ? [String(schedule.days[0]), String(schedule.days[1])] : ['1', '15']);
  const [from, setFrom] = useState(!isMonthly(schedule) && 'from' in schedule ? schedule.from : '');
  const [paycheck, setPaycheck] = useState(asText(settings.paycheckCents));
  const [timeZone, setTimeZone] = useState(settings.timeZone);
  const [name, setName] = useState('');
  const [mine, setMine] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState('');
  const [theme, setTheme] = useState(readTheme);
  const zones = [...new Set([settings.timeZone, ...Intl.supportedValuesOf('timeZone').filter((z) => /^(America|Pacific)\//.test(z))])];
  return (
    <Screen title="Settings" back={backTo('') || undefined}>
      <nav className="rows" aria-label="Settings">
        <Row href="/backup" title="Backup and restore" detail={state.lastBackup ? `Last good backup: ${showTime(state.lastBackup)}` : 'No backup yet'} />
        <Row href="/two-step" title="Two-factor sign-in" detail={state.twoStep ? 'On for you' : 'Off for you. Asks for a code from your phone as well as your password.'} />
        <Row href="/calendar" title="Due dates in your calendar" detail={state.settings.calendarOn ? 'On' : 'Off'} />
        <Row href="/email" title="Reminders by email" detail={state.email?.problem ? 'Needs a look. The last one did not reach everyone.' : state.email?.on ? 'On' : 'Off'} />
        <Row href="/import-bills" title="Add bills from a spreadsheet" />
        {!settings.legacyImported && <Row href="/import" title="Import from the old app" />}
        <Row href="/setup" title="Setup steps" detail="Paydays, accounts, bills, cards and reminders" />
        <Row href="/about" title="About Duewright" detail={state.update?.newer ? `Version ${state.version}. Version ${state.update.newer} is available.` : `Version ${state.version}`} />
      </nav>
      <section>
        <h2>Paydays</h2>
        <Form busy={main.busy} error={main.error} action="Save" onSubmit={() => {
          setDone('');
          const isDay = (day: number) => Number.isInteger(day) && day >= 1 && day <= 31;
          const day = Number(billDay);
          const two = days.map(Number) as [number, number];
          if (often === 'month' && !isDay(day)) return main.setError('Enter a day from 1 to 31.');
          if (often === 'twice' && !two.every(isDay)) return main.setError('Enter both paydays as days from 1 to 31.');
          if ((often === '1' || often === '2') && !from) return main.setError('Enter the date of your last or next payday.');
          const cents = paycheck.trim() === '' ? null : parseMoney(paycheck);
          if (often !== 'month' && paycheck.trim() !== '' && (cents === null || cents < 0)) return main.setError('Enter the usual paycheck, like 1200.00, or leave it empty.');
          void main.save('PUT', '/api/settings', {
            billDay: isDay(day) ? day : settings.billDay, timeZone, paydays: often === 'month' ? null : often === 'twice' ? { days: two } : { everyWeeks: Number(often), from },
            ...(often !== 'month' && { paycheckCents: cents }),
          }, () => setDone('settings'));
        }}>
          <Select label="How often does money come in?" value={often} onValue={setOften} options={[
            ['month', 'Once a month'], ['twice', 'Twice a month, on set days'], ['2', 'Every two weeks'], ['1', 'Every week']]} />
          {often === 'month' && <Field label="Day of the month you usually pay bills" hint="Usually the day your deposit arrives." inputMode="numeric" value={billDay} onValue={setBillDay} />}
          {often === 'twice' && <>
            <Field label="First payday of the month" hint="The day, from 1 to 31." inputMode="numeric" value={days[0]} onValue={(v) => setDays([v, days[1]])} />
            <Field label="Second payday of the month" hint="Use 31 for the last day of the month." inputMode="numeric" value={days[1]} onValue={(v) => setDays([days[0], v])} />
          </>}
          {(often === '1' || often === '2') && <Field label="Date of your last or next payday" type="date" value={from} onValue={setFrom} />}
          {often !== 'month' && <>
            <MoneyField label="What one paycheck usually brings (optional)" value={paycheck} onValue={setPaycheck}
              hint="With this, money is kept back when the bills on a later payday need more than that paycheck. Use the lower amount if it varies." />
            <p className="hint">Each payday gets its own short session. It pays what is due before the next payday. A card with no due day is paid on the first payday of the month.</p>
          </>}
          <Select label="Time zone" value={timeZone} onValue={setTimeZone} options={zones.map((z) => [z, z.replaceAll('_', ' ')])} />
        </Form>
        <p role="status">{done === 'settings' && '✓ Saved.'}</p>
      </section>
      <section>
        <h2>Light or dark</h2>
        <Select label="Colors on this device" hint="Changes this device only, right away." value={theme}
          onValue={(v) => { saveTheme(v as Theme); setTheme(v as Theme); }}
          options={[['device', 'Same as this device'], ['light', 'Always light'], ['dark', 'Always dark']]} />
      </section>
      <section>
        <h2>People</h2>
        <ul>{state.people.map((p) => <li key={p.id}>{p.name}{p.id === state.me.id && ' (you)'}{!p.canSignIn && ' (no account)'}</li>)}</ul>
        <details>
          <summary>Add an account for the other person</summary>
          <Form busy={person.busy} error={person.error} action="Add this person" onSubmit={() =>
            void person.save('POST', '/api/people', { name, password: newPassword, current: mine }, () => { setName(''); setNewPassword(''); setMine(''); setDone('person'); })}>
            <Field label="Their name" hint="If they are listed above, use the same name." value={name} onValue={setName} autoComplete="off" />
            <Field label="Their password" hint="At least 10 characters." type="password" value={newPassword} onValue={setNewPassword} autoComplete="new-password" />
            <Field label="Your own password" hint="To be sure it is you." type="password" value={mine} onValue={setMine} autoComplete="current-password" />
          </Form>
          <p role="status">{done === 'person' && '✓ Added. They can sign in now.'}</p>
        </details>
        {state.people.filter((p) => p.canSignIn && p.id !== state.me.id).map((p) => <TurnOff key={p.id} person={p} />)}
        <details>
          <summary>Change my password</summary>
          <Form busy={password.busy} error={password.error} action="Change it" onSubmit={() =>
            void password.save('POST', '/api/password', { current, next }, () => { setCurrent(''); setNext(''); setDone('password'); })}>
            <Field label="Current password" type="password" value={current} onValue={setCurrent} autoComplete="current-password" />
            <Field label="New password" hint="At least 10 characters." type="password" value={next} onValue={setNext} autoComplete="new-password" />
          </Form>
          <p role="status">{done === 'password' && '✓ Changed. Your other devices were signed out.'}</p>
        </details>
      </section>
      <SignOut />
    </Screen>
  );
}

function TurnOff({ person }: { person: { id: string; name: string } }) {
  const { busy, error, save } = useSave();
  const [password, setPassword] = useState('');
  return (
    <details>
      <summary>Turn off {person.name}'s account</summary>
      <p>{person.name} is signed out everywhere and can no longer sign in. Everything {person.name} recorded stays. You can add the account again later, with a new password.</p>
      <p className="hint">Check these too: <a href="#/email">who gets the reminder emails</a>, and <a href="#/calendar">the calendar address</a> if {person.name} has it.</p>
      <Form busy={busy} error={error} action={`Turn off ${person.name}'s account`} onSubmit={() => void save('POST', `/api/people/${person.id}/turn-off`, { password })}>
        <Field label="Your own password" hint="To be sure it is you." type="password" value={password} onValue={setPassword} autoComplete="current-password" />
      </Form>
    </details>
  );
}

export function BackupScreen() {
  const { state, signedOut } = useApp();
  const { busy, error, setError, run, save } = useSave();
  const getting = useSave();
  const [password, setPassword] = useState('');
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ exportedAt: string; tables: Record<string, unknown[]> } | null>(null);
  return (
    <Screen title="Backup and restore" back="/settings">
      <p>{state.lastBackup ? `Last good backup: ${showTime(state.lastBackup)}.` : 'No backup yet.'} A copy is made every night on the server.</p>
      <div className="stack">
        <button className="primary" disabled={busy} onClick={() => void save('POST', '/api/backup', {})}>Make a backup now</button>
      </div>
      <section>
        <h2>Download everything</h2>
        <Notice>The file holds all your household's figures, and what is needed to sign in as each of you. Passwords are scrambled in it, but someone with the file could try to guess them. Keep it somewhere private, and never attach it to a GitHub issue.</Notice>
        <Form busy={getting.busy} error={getting.error} action="Download everything as a file" busyAction="Getting it ready…" onSubmit={() => {
          setSaved(false);
          void getting.run(async () => {
            const file = await api<object>('POST', '/api/export', { password });
            download(`duewright-backup-${state.today}.json`, 'application/json', JSON.stringify(file));
            setPassword('');
            setSaved(true);
          });
        }}>
          <Field label="Your Duewright password" hint="To be sure it is you." type="password" autoComplete="current-password" value={password} onValue={setPassword} />
        </Form>
        <p role="status">{saved && '✓ The file is in your downloads.'}</p>
      </section>
      <section>
        <h2>Restore from a file</h2>
        <p>This replaces everything in Duewright with what is in the file. A backup of the current data is made first.</p>
        <input ref={input} type="file" accept="application/json,.json" aria-label="Backup file" onChange={async (e) => {
          setError(null);
          setFile(null);
          try {
            const data = JSON.parse(await e.target.files![0]!.text());
            if (data?.format !== 'duewright-backup' || !data.tables) throw new Error();
            setFile(data);
          } catch {
            setError('That file is not a Duewright backup. Nothing was changed.');
          }
        }} />
        {!file && <Problem text={error} />}
        {file && (
          <div className="problem">
            <p><strong>Replace everything with this file?</strong></p>
            <p>Made {showTime(file.exportedAt)}, with {count(file.tables.bills?.length ?? 0, 'bill')} and {count(file.tables.payments?.length ?? 0, 'payment')}. Everyone will need to sign in again, with the password they had then.</p>
            <Field label="Your password now" hint="To be sure it is you." type="password" autoComplete="current-password" value={confirm} onValue={setConfirm} />
            <Problem text={error} />
            <button className="danger" disabled={busy} onClick={() => void run(async () => { await api('POST', '/api/restore', { password: confirm, file }); signedOut(); })}>
              {busy ? 'Restoring…' : 'Yes, replace everything'}
            </button>
            <button onClick={() => { setFile(null); setConfirm(''); setError(null); if (input.current) input.current.value = ''; }}>Cancel</button>
          </div>
        )}
      </section>
    </Screen>
  );
}

type Entry = { id: number; at: string; who: string | null; detail: string };
export function History() {
  const { run, error } = useSave();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  // Loads once, when the screen opens.
  useEffect(() => { void run(async () => setEntries(await api<Entry[]>('GET', '/api/audit'))); }, []);
  return (
    <Screen title="History">
      <Problem text={error} />
      {entries?.length === 0 && <p>Nothing yet.</p>}
      <ul className="log card">{entries?.map((e) => <li key={e.id}><small>{showTime(e.at)}{e.who && ` · ${e.who}`}</small>{e.detail}</li>)}</ul>
    </Screen>
  );
}

const ASK_EVERY_MS = 3_000;
const GIVE_UP_MS = 15 * 60_000;

function UpdateButton({ version, last }: { version: string; last: SelfUpdate['last'] }) {
  const { state, setState } = useApp();
  const { busy, error, save } = useSave();
  const [late, setLate] = useState(false);
  const running = last?.version === version && (last.state === 'waiting' || last.state === 'running');
  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    const timer = setInterval(async () => {
      try {
        const next = await api('GET', '/api/state');
        // The page itself is from the old version too.
        if (next.version === version) window.location.reload();
        else setState(next);
      } catch {
        // It is away for a moment while it switches.
      }
      if (Date.now() - started > GIVE_UP_MS) setLate(true);
    }, ASK_EVERY_MS);
    return () => clearInterval(timer);
  }, [running, version, setState]);
  if (running && !late) return <p role="status"><strong>Updating to {version}.</strong> This takes a minute or two. Duewright may be away for a moment, and this page comes back by itself.</p>;
  return (
    <>
      {running && <p className="problem">This is taking too long. Tell whoever looks after the server.</p>}
      {last?.version === version && last.state === 'failed' && (
        <p className="problem"><strong>The update did not work.</strong> You are still on version {state.version}, and your records are as they were. Try once more. If it fails again, tell whoever looks after the server.</p>
      )}
      <p>Your records are copied first. Finish anything you are typing, and check that nobody else is using Duewright.</p>
      <Problem text={error} />
      <button className="primary" disabled={busy} onClick={() => { setLate(false); void save('POST', '/api/update', { version }); }}>Update to {version}</button>
    </>
  );
}

export function About() {
  const { state } = useApp();
  return (
    <Screen title="About" back="/settings">
      <BigLogo />
      <p>Version {state.version}</p>
      {state.update?.newer ? (
        <Notice><strong>Version {state.update.newer} is available.</strong> {!state.selfUpdate && 'Whoever looks after the server can install it. '}
          <a href={`${branding.source}/releases/tag/v${state.update.newer}`} target="_blank" rel="noreferrer">See what is new</a>
          {!state.selfUpdate && <>{' · '}<a href={`${branding.source}/blob/main/docs/server-notes.md#5-update`} target="_blank" rel="noreferrer">How to update</a></>}
          {state.selfUpdate && <UpdateButton version={state.update.newer} last={state.selfUpdate.last} />}</Notice>
      ) : (
        <p className="hint">{!state.update ? 'Looking for updates is turned off on the server.'
          : state.update.checkedAt ? `✓ This is the newest version. Checked ${showTime(state.update.checkedAt)}.` : 'The server has not been able to look for updates yet.'}</p>
      )}
      <p>Duewright never moves money and never stores bank logins. You pay at each biller's own site or by phone, then record it here.</p>
      <p>Free software under the GNU AGPL, version 3, with no warranty. <a href={branding.source} target="_blank" rel="noreferrer">Source code and license</a></p>
    </Screen>
  );
}
