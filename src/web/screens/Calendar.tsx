import { useState } from 'react';
import type { AppState } from '../../server/store.ts';
import { api } from '../api.ts';
import { Field, Notice, Problem, Screen, useApp, useSave } from '../ui.tsx';

/** Due dates in the household's own calendar app. Off until someone turns it on. */
export function CalendarFeed() {
  const { state, setState } = useApp();
  const { busy, error, run } = useSave();
  const [address, setAddress] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const set = (on: boolean) => void run(async () => {
    const { key, state: next } = await api<{ key: string | null; state: AppState }>('POST', '/api/calendar', { on });
    setState(next);
    setAddress(key && `${window.location.origin}/calendar/${key}.ics`);
    setCopied(false);
  });
  const on = state.settings.calendarOn;
  if (state.practice) return <Screen title="Due dates in your calendar" back="/settings"><p>This is not available while practicing.</p></Screen>;
  return (
    <Screen title="Due dates in your calendar" back="/settings">
      <p>Your calendar app can show when each bill and card is due, plus bill day and yearly jobs. It shows names and dates, never amounts.</p>
      {state.settings.sampleData && <Notice>The calendar stays empty while the sample data is here.</Notice>}
      <Problem text={error} />
      {address && (
        <>
          <p className="good" role="status"><strong>✓ Your calendar address is ready.</strong> It is shown only this once.</p>
          <Field label="Calendar address" readOnly value={address} onValue={() => {}} onFocus={(e) => e.target.select()} />
          <button className="primary" onClick={() => void run(async () => {
            try { await navigator.clipboard.writeText(address); } catch { throw new Error('It could not be copied. Select the address above and copy it yourself.'); }
            setCopied(true);
          })}>Copy the address</button>
          <p role="status">{copied && '✓ Copied.'}</p>
          <section>
            <h2>Add it to your phone or computer</h2>
            <ul>
              <li><strong>iPhone or iPad:</strong> in the Calendar app, tap Calendars, Add Calendar, Add Subscription Calendar, and paste it.</li>
              <li><strong>Outlook or Thunderbird on a computer:</strong> add a calendar from the internet, and paste it.</li>
              <li><strong>Google Calendar:</strong> it cannot reach a private server. Use the file below instead.</li>
            </ul>
          </section>
          <Notice>Anyone who has this address and can reach your server can see your bill names and due dates. If it gets out, make a new one.</Notice>
        </>
      )}
      {!address && on && <p className="good"><strong>✓ It is on.</strong> The address was shown when it was made. For another device, or if you lost it, make a new one. The old one stops working.</p>}
      {!on && <button className="primary" disabled={busy} onClick={() => set(true)}>Turn it on</button>}
      {on && !address && <button disabled={busy} onClick={() => set(true)}>Make a new address</button>}
      {on && <button disabled={busy} onClick={() => set(false)}>Turn it off</button>}
      <section>
        <h2>Or use a file</h2>
        <p>This holds the next 12 months as they stand today. It does not update itself.</p>
        <a className="button" href="/api/calendar.ics" download>Download a calendar file</a>
      </section>
    </Screen>
  );
}
