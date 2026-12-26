import { useState } from 'react';
import { encode } from 'uqr';
import type { AppState } from '../../server/store.ts';
import { api } from '../api.ts';
import { count, Field, Form, Notice, Problem, Screen, useApp, useSave } from '../ui.tsx';

/** Drawn as one shape, dark on white, because some cameras cannot read other colors. */
function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 4 });
  const dark = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="QR code for your authenticator app">
      <path fill="#fff" d={`M0 0h${size}v${size}H0z`} /><path fill="#000" d={dark} />
    </svg>
  );
}

function TurnOn({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const { setState } = useApp();
  const { busy, error, run } = useSave();
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  if (!setup) {
    return (
      <>
        <p>After your password, Duewright also asks for a six-digit code from an app on your phone. Someone who learns your password still cannot get in.</p>
        <p>You need an authenticator app. Most password managers include one, and so do phones.</p>
        <Problem text={error} />
        <button className="primary" disabled={busy} onClick={() => void run(async () => setSetup(await api('POST', '/api/two-step/start', {})))}>Set it up</button>
      </>
    );
  }
  return (
    <Form busy={busy} error={error} action="Turn it on" onSubmit={() => void run(async () => {
      const { backupCodes, state } = await api<{ backupCodes: string[]; state: AppState }>('POST', '/api/two-step/on', { password, secret: setup.secret, code });
      onCodes(backupCodes);
      setState(state);
    })}>
      <h2>1. Add Duewright to your authenticator app</h2>
      <p>On another device, scan this with the app:</p>
      <QrCode text={setup.uri} />
      <a className="button" href={setup.uri}>The app is on this device</a>
      <details>
        <summary>Type it in instead</summary>
        <p>Choose a time-based code, and enter this key:</p>
        <p className="code">{setup.secret.match(/.{4}/g)!.join(' ')}</p>
      </details>
      <h2>2. Check that it works</h2>
      <Field label="Six-digit code from the app" inputMode="numeric" autoComplete="one-time-code" value={code} onValue={setCode} />
      <Field label="Your password" type="password" autoComplete="current-password" value={password} onValue={setPassword} />
    </Form>
  );
}

function TurnOff() {
  const { busy, error, save } = useSave();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  return (
    <details>
      <summary>Turn it off</summary>
      <p>To use a new phone or get new backup codes, turn it off here and then on again.</p>
      <Form busy={busy} error={error} action="Turn it off" onSubmit={() => void save('POST', '/api/two-step/off', { password, code })}>
        <Field label="Your password" type="password" autoComplete="current-password" value={password} onValue={setPassword} />
        <Field label="Code from the app, or a backup code" autoComplete="one-time-code" value={code} onValue={setCode} />
      </Form>
    </details>
  );
}

export function TwoStep() {
  const { state } = useApp();
  const [codes, setCodes] = useState<string[] | null>(null);
  const left = state.twoStep?.backupCodesLeft ?? 0;
  return (
    <Screen title="Two-factor sign-in" back="/settings">
      {codes ? (
        <>
          <p className="good" role="status"><strong>✓ It is on.</strong> Your other devices were signed out.</p>
          <h2>Save your backup codes now</h2>
          <p>They are shown only this once. If you lose your phone, each one signs you in one time. Keep them in your password manager or on paper, not only on that phone.</p>
          <ul className="code">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <button className="primary" onClick={() => setCodes(null)}>I've saved them</button>
        </>
      ) : state.twoStep ? (
        <>
          <p className="good"><strong>✓ It is on for {state.me.name}.</strong> You have {count(left, 'backup code')} left.</p>
          {left <= 2 && <Notice>You are almost out of backup codes. Turn this off and on again to get new ones.</Notice>}
          <p>Each person turns it on for their own account.</p>
          <TurnOff />
        </>
      ) : <TurnOn onCodes={setCodes} />}
    </Screen>
  );
}
