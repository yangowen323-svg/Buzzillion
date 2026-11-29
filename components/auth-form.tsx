'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, KeyRound, Mail, UserRound } from 'lucide-react';
import { accountRequest } from './account-client';
import { AccountFrame } from './account-frame';

type Mode = 'login' | 'register' | 'reset' | 'password';
const copy = {
  login: ['Sign in', 'Pick up where you left off.', 'Sign in'],
  register: ['Create an account', 'Save your Classic stats and unlock achievements.', 'Send confirmation email'],
  reset: ['Reset your password', 'Receive a secure reset link by email.', 'Send reset link'],
  password: ['Choose a new password', 'Use at least 10 characters.', 'Update password'],
};

export function AuthForm({ mode, enabled, google = false, invalidLink = false, registration = true }: {
  mode: Mode; enabled: boolean; google?: boolean; invalidLink?: boolean; registration?: boolean;
}) {
  const [error, setError] = useState(invalidLink ? 'That link could not be verified. Request a new email and try again.' : '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [title, subtitle, button] = copy[mode];
  async function invoke(data: object) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await accountRequest<{ message?: string; next?: string }>('/api/account/auth', data);
      if (result.next) window.location.assign(result.next);
      else setMessage(result.message ?? '');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void invoke({ action: mode, ...fields });
  }
  return <AccountFrame>
    <section className="panel auth-panel" aria-labelledby="auth-title">
      <div className="large-icon">{mode === 'reset' || mode === 'password' ? <KeyRound size={25} /> : <UserRound size={25} />}</div>
      <h1 id="auth-title">{title}</h1><p className="subheading">{subtitle}</p>
      {enabled ? mode === 'register' && !registration ? <div className="account-notice">
        <p>Account registration is closed.</p><Link href="/login">Sign in</Link>
      </div> : <>
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="account-notice" role="status"><Mail size={17} />{message}</p>}
        <form className="account-form" onSubmit={submit}>
          {mode !== 'password' && <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>}
          {mode !== 'reset' && <label>Password<input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'login' ? undefined : 10} maxLength={128} required /></label>}
          <button className="primary" disabled={busy}>{busy ? 'Working…' : button} <ArrowRight size={17} /></button>
        </form>
        {google && (mode === 'login' || mode === 'register') && <button className="secondary google-button" disabled={busy} onClick={() => void invoke({ action: 'google' })}>Continue with Google</button>}
        <div className="auth-links">
          {mode === 'login' ? <>{registration && <Link href="/register">Create an account</Link>}<Link href="/reset-password">Forgot your password?</Link></>
            : <Link href="/login">Back to sign in</Link>}
        </div>
      </> : <p className="account-notice">Accounts are offline. Classic is available in guest mode.</p>}
      <Link href="/" className="text-button guest-link">Continue as guest <ArrowRight size={15} /></Link>
    </section>
  </AccountFrame>;
}
