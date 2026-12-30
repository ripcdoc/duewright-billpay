import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AppState } from '../../server/store.ts';
import { api } from '../api.ts';
import { branding } from '../branding.ts';
import { Credit, Field, Form } from '../ui.tsx';

/** Around everything a person sees before signing in. Anyone can open it, so it never shows names, figures or the version. */
const Door = ({ children }: { children: ReactNode }) => (
  <div className="door">
    <header className="sky">
      <div>
        <img className="logo" src={branding.logo.onDark} width="743" height="104" alt={branding.fullName} />
        <p>{branding.tagline}</p>
      </div>
      <div className="sunrise"><img src={branding.mascot.image} width="636" height="825" alt="" /></div>
    </header>
    <div className="door-side">
      <main className="stack">{children}</main>
      <Credit />
    </div>
  </div>
);

export function SignIn({ isSetup, onDone }: { isSetup: boolean; onDone: (state: AppState) => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  /** Null until the password was right and this person's second step is needed. */
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const answer = await api<AppState | { needsCode: true }>('POST', isSetup ? '/api/setup' : '/api/login', { name, password, ...(code !== null && { code }) });
      if (!('needsCode' in answer)) return onDone(answer);
      setCode('');
      setBusy(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
      setBusy(false);
    }
  }
  if (code !== null) {
    return (
      <Door>
        <h1>Enter your code</h1>
        <Form onSubmit={() => void submit()} busy={busy} error={error} action="Sign in" goBack={() => { setCode(null); setPassword(''); setError(null); }}>
          <Field label="Code" hint="The six digits in your authenticator app, or one of your backup codes." value={code} onValue={setCode} autoComplete="one-time-code" autoFocus />
        </Form>
        <details>
          <summary>Lost your phone and your backup codes?</summary>
          <p>Ask whoever looks after the server. The reset command in the server notes gives you a new password and turns this off. Your records are safe.</p>
        </details>
      </Door>
    );
  }
  return (
    <Door>
      <h1>{isSetup ? 'Welcome. Who are you?' : 'Welcome back'}</h1>
      <p>{isSetup ? 'Make the first account. You can add the other person next, in Settings.' : "Sign in to see what's due and what's coming."}</p>
      <Form onSubmit={() => void submit()} busy={busy} error={error} action={isSetup ? 'Create my account' : 'Sign in'}>
        <Field label="Your name" value={name} onValue={setName} autoComplete="username" autoCapitalize="words" />
        <Field label="Password" hint={isSetup ? 'At least 10 characters. Keep it in your password manager.' : undefined} type="password"
          value={password} onValue={setPassword} autoComplete={isSetup ? 'new-password' : 'current-password'} />
      </Form>
      {!isSetup && (
        <details>
          <summary>Forgot your password?</summary>
          <p>Ask whoever looks after the server. They can give you a new one with the reset command in the server notes. Your records are safe.</p>
        </details>
      )}
    </Door>
  );
}
