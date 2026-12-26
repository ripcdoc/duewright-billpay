import { useState } from 'react';
import type { AppState } from '../../server/store.ts';
import { api } from '../api.ts';
import { branding } from '../branding.ts';
import { Field, Form } from '../ui.tsx';

export function SignIn({ isSetup, onDone }: { isSetup: boolean; onDone: (state: AppState) => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onDone(await api('POST', isSetup ? '/api/setup' : '/api/login', { name, password }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <img className="logo" src={branding.logo.withTagline} width="743" height="132" alt={`${branding.fullName}. ${branding.tagline}`} />
      <h1>{isSetup ? 'Welcome. Who are you?' : 'Sign in'}</h1>
      {isSetup && <p>Make the first account. You can add the other person next, in Settings.</p>}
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
      <p className="credit">{branding.credit}</p>
    </div>
  );
}
