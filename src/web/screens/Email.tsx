import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { EmailView } from '../../server/email-settings.ts';
import type { AppState } from '../../server/store.ts';
import { api } from '../api.ts';
import { Field, Form, Notice, Problem, Screen, Select, useApp, useSave } from '../ui.tsx';

const link = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer">{text}</a>;
type Provider = { name: string; host: string; port: number; help: ReactNode };
/** Server names and steps from each provider's own help pages, checked in December 2026. */
const PROVIDERS: Record<string, Provider> = {
  gmail: { name: 'Gmail', host: 'smtp.gmail.com', port: 587, help: (
    <ol>
      <li>Turn on {link('https://myaccount.google.com/signinoptions/two-step-verification', '2-Step Verification')} for your Google account, if it is off. Google needs it for this.</li>
      <li>Open {link('https://myaccount.google.com/apppasswords', "Google's app passwords page")}, type "Duewright" as the name, and create one.</li>
      <li>Copy the 16 letters it shows into the box below.</li>
    </ol>
  ) },
  yahoo: { name: 'Yahoo Mail', host: 'smtp.mail.yahoo.com', port: 465, help: (
    <ol>
      <li>Open your {link('https://login.yahoo.com/account/security', 'Yahoo account security page')}.</li>
      <li>Under External connections, choose Create app password. Type "Duewright" as the name. If it is not there, Yahoo does not offer it for your account yet.</li>
      <li>Copy it into the box below.</li>
    </ol>
  ) },
  icloud: { name: 'iCloud Mail', host: 'smtp.mail.me.com', port: 587, help: (
    <ol>
      <li>Sign in at {link('https://account.apple.com', 'account.apple.com')}.</li>
      <li>Find App-Specific Passwords, type "Duewright" as the name, and create one.</li>
      <li>Copy it into the box below. Use your full iCloud address, ending in @icloud.com, @me.com or @mac.com.</li>
    </ol>
  ) },
};
/** Settings made on the server may have a name in front of the address. */
const senderAddress = (from: string) => /<([^<>]+)>/.exec(from)?.[1] ?? from;
const OTHER = 'other';
const OUTLOOK = 'outlook';
/** A separate sign-in name only has a box under "Another provider". */
const providerOf = ({ host, port, user, from }: EmailView) =>
  !host ? 'gmail' : Object.keys(PROVIDERS).find((key) => PROVIDERS[key]!.host === host && PROVIDERS[key]!.port === port && user === from) ?? OTHER;

function Setup({ now, onDone, goBack }: { now: EmailView; onDone: (view: EmailView) => void; goBack?: () => void }) {
  const { setState } = useApp();
  const { busy, error, setError, run } = useSave();
  const [choice, setChoice] = useState(providerOf(now));
  const [from, setFrom] = useState(now.from);
  const [mailPassword, setMailPassword] = useState('');
  const [to, setTo] = useState(now.to.join(', '));
  const [host, setHost] = useState(now.host);
  const [port, setPort] = useState(String(now.port));
  const [user, setUser] = useState(now.user === now.from ? '' : now.user);
  const [password, setPassword] = useState('');
  const provider = PROVIDERS[choice];
  const keeps = now.source === 'app';
  function submit() {
    const isAddress = (text: string) => /^[^\s@,;<>"()\\]+@[^\s@,;<>"()\\]+\.[^\s@,;<>"()\\]+$/.test(text);
    const sender = from.trim();
    const receivers = [...new Set(to.split(/[\s,;]+/).filter(Boolean))];
    const server = provider ? provider.host : host.trim().toLowerCase();
    if (!isAddress(sender)) return setError('Enter the full email address that sends the reminders, like name@example.com.');
    if (!provider && !/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(server)) return setError('Enter the name of the outgoing mail server, like smtp.example.com.');
    if (!keeps && !mailPassword.trim()) return setError('Enter the app password.');
    if (receivers.length > 5) return setError('Up to 5 addresses can get the reminders.');
    const wrong = receivers.find((r) => !isAddress(r));
    if (wrong) return setError(`"${wrong}" is not a full email address.`);
    if (!password) return setError('Enter your Duewright password.');
    void run(async () => {
      const { state, email } = await api<{ state: AppState; email: EmailView }>('POST', '/api/email', {
        password, host: server, port: provider ? provider.port : Number(port), user: (!provider && user.trim()) || sender, from: sender,
        to: receivers.length ? receivers : [sender], mailPassword: mailPassword.trim() || null,
      });
      setState(state);
      onDone(email);
    });
  }
  const choose = <Select label="Who provides the email account that sends them?" value={choice} onValue={(v) => { setChoice(v); setError(null); }} options={[
    ...Object.entries(PROVIDERS).map(([key, p]): [string, string] => [key, p.name]), [OUTLOOK, 'Outlook.com or Hotmail'], [OTHER, 'Another provider'],
  ]} />;
  if (choice === OUTLOOK) {
    return (
      <>
        {choose}
        <Notice><strong>This one cannot send them.</strong> Microsoft is ending the kind of sign-in Duewright uses. A Gmail, Yahoo or iCloud account can send the reminders instead, and your Outlook address can still get them.</Notice>
        {goBack && <button onClick={goBack}>Go back</button>}
      </>
    );
  }
  return (
    <Form busy={busy} error={error} action="Send a test and turn it on" busyAction="Sending a test. This can take a minute…" onSubmit={submit} {...(goBack && { goBack })}>
      {choose}
      <section>
        <h2>Get an app password</h2>
        <p>An app password is a second password that your mail provider makes for one app. Your usual password usually does not work here, and you can cancel an app password at any time without changing your own.</p>
        {provider ? provider.help : <p>Look for "app password" and "SMTP" in your provider's help pages. If it has no app passwords, use the password for your mail account.</p>}
      </section>
      <Field label="Email address that sends them" type="email" autoComplete="off" value={from} onValue={setFrom} />
      {!provider && (
        <>
          <Field label="Outgoing mail server" hint="Your provider calls it the SMTP server." placeholder="smtp.example.com" autoComplete="off" autoCapitalize="none" value={host} onValue={setHost} />
          <Select label="Port" hint="587 is right for most providers." value={port} onValue={setPort} options={[['587', '587'], ['465', '465'], ['2525', '2525']]} />
          <Field label="Sign-in name, if it is not the address" autoComplete="off" autoCapitalize="none" value={user} onValue={setUser} />
        </>
      )}
      <Field label="App password" hint={keeps ? 'Leave empty to keep the one that is saved.' : undefined} type="password" autoComplete="new-password" value={mailPassword} onValue={setMailPassword} />
      <Field label="Who gets the reminders?" hint="Leave empty to use the same address. Put a comma between several." autoComplete="off" autoCapitalize="none" value={to} onValue={setTo} />
      <Field label="Your Duewright password" hint="To be sure it is you." type="password" autoComplete="current-password" value={password} onValue={setPassword} />
    </Form>
  );
}

function Switch({ to, action, onDone }: { to: 'off' | 'server'; action: string; onDone: (next: { state: AppState; email: EmailView }) => void }) {
  const { busy, error, run } = useSave();
  const [password, setPassword] = useState('');
  return (
    <Form busy={busy} error={error} action={action} onSubmit={() => void run(async () => onDone(await api('POST', '/api/email/switch', { password, to })))}>
      <Field label="Your own password" hint="To be sure it is you." type="password" autoComplete="current-password" value={password} onValue={setPassword} />
    </Form>
  );
}

/** Reminders by email, set up here from start to end, with nothing to do on the server. */
export function EmailReminders() {
  const { state, setState } = useApp();
  const { busy, error, run } = useSave();
  const [view, setView] = useState<EmailView | null>(null);
  const [changing, setChanging] = useState(false);
  const [done, setDone] = useState('');
  // Loads once, when the screen opens.
  useEffect(() => { if (!state.practice) void run(async () => setView(await api<EmailView>('GET', '/api/email'))); }, []);
  const title = 'Reminders by email';
  if (state.practice) return <Screen title={title} back="/settings"><p>This is not available while practicing.</p></Screen>;
  const switched = (next: { state: AppState; email: EmailView }) => {
    setDone('');
    setState(next.state);
    setView(next.email);
  };
  const isOn = view !== null && view.source !== null;
  return (
    <Screen title={title} back="/settings">
      <p>Duewright can email you when a bill is coming due. Each reminder is sent once, after 9 in the morning. It names the bill and the date, never an amount.</p>
      {state.settings.sampleData && <Notice>No reminders are sent while the sample data is here. A test still works.</Notice>}
      {!view && <Problem text={error} />}
      {view && isOn && !changing && (
        <>
          {view.problem
            ? <div className="problem"><strong>The last reminder did not reach everyone.</strong> {view.problem}</div>
            : <p className="good" role="status"><strong>✓ It is on.</strong> {done === 'saved' && 'A test message is on its way. If you do not see it in a few minutes, look in the spam folder.'}</p>}
          <div className="card">
            <p><strong>Sent from:</strong> {view.from}</p>
            <p><strong>Sent to:</strong> {view.to.join(', ')}</p>
            <p><strong>Mail server:</strong> {view.host}, port {view.port}</p>
          </div>
          {view.source === 'server' && <p>These settings were made on the server itself. If you change them here, the ones you enter here are used instead.</p>}
          <Problem text={error} />
          <button className="primary" disabled={busy} onClick={() => { setDone(''); void run(async () => {
            await api('POST', '/api/email/test', {});
            setView({ ...view, problem: null });
            setState(await api('GET', '/api/state'));
            setDone('test');
          }); }}>{busy ? 'One moment…' : 'Send test'}</button>
          <details>
            <summary>It went to the spam folder</summary>
            <p>Do these two things in the mail account that gets the reminders. Each person who gets them does this once.</p>
            <ol>
              <li>Open the message and mark it as not spam.</li>
              <li>Add {senderAddress(view.from)} to your contacts. Gmail then normally keeps its messages out of spam.</li>
            </ol>
          </details>
          <p role="status">{done === 'test' && '✓ Sent. If you do not see it in a few minutes, look in the spam folder.'}</p>
          <button disabled={busy} onClick={() => { setDone(''); setChanging(true); }}>Change the settings</button>
          <details>
            <summary>Turn off reminders by email</summary>
            <p>Nobody here gets them any more. You can set them up again at any time.</p>
            <Switch to="off" action="Turn it off" onDone={switched} />
          </details>
        </>
      )}
      {view && !isOn && view.hasServerSettings && (
        <>
          <Notice>It is off. The server has email settings of its own, which you can use again.</Notice>
          <details>
            <summary>Use the server's settings again</summary>
            <Switch to="server" action="Use the server's settings" onDone={switched} />
          </details>
        </>
      )}
      {view && (!isOn || changing) && (
        <Setup key={String(changing)} now={view} onDone={(next) => { setView(next); setChanging(false); setDone('saved'); }} {...(changing && { goBack: () => setChanging(false) })} />
      )}
      <details>
        <summary>Where is the password kept?</summary>
        <p>Only on your Duewright server, in a file of its own that is not scrambled. Whoever looks after the server could read it, and a copy of the whole server includes it. That is why an app password is better than your usual one.</p>
        <p>It is never shown again, not even here. It is not in Duewright's backups, the file you can download, or the History. After moving to a new server, set this up again.</p>
        <p>Turning this off here removes the password from the server. To be thorough, cancel it with your mail provider too.</p>
      </details>
    </Screen>
  );
}
