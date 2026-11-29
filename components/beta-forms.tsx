'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Send } from 'lucide-react';
import { feedbackAreas, feedbackKinds } from '@/lib/beta/feedback';
import { feedbackContextStorage } from './feedback-link';
import { accountRequest } from './account-client';
import styles from './beta.module.css';

export function BetaAdmission({ destination }: { destination: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef<{ code: string; id: string }>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setPending(true);
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    if (attempt.current?.code !== code) attempt.current = { code, id: crypto.randomUUID() };
    try {
      await accountRequest('/api/beta/redeem', { code, requestId: attempt.current.id });
      window.location.assign(destination);
    } catch (failure) {
      setError((failure as Error).message);
      setPending(false);
    }
  }

  return <form className={'account-form ' + styles.form} method="post" action="/api/beta/redeem" onSubmit={submit}>
    <label htmlFor="beta-invitation">Invitation code</label>
    <input id="beta-invitation" name="code" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
      maxLength={96} required aria-invalid={error ? true : undefined} aria-describedby={error ? 'beta-invitation-error' : undefined}/>
    {error && <p className="error" id="beta-invitation-error" role="alert">{error}</p>}
    <button className="primary" type="submit" disabled={pending}>
      {pending ? 'Checking invitation…' : 'Enter private beta'} <ArrowRight size={17}/>
    </button>
  </form>;
}

export function BetaFeedback() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [context, setContext] = useState<string>();
  const attempt = useRef<{ payload: string; id: string }>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try { setContext(sessionStorage.getItem(feedbackContextStorage) ?? undefined); } catch { /* General feedback remains available. */ }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function clearContext() {
    try { sessionStorage.removeItem(feedbackContextStorage); } catch { /* Nothing to clear. */ }
    setContext(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSent(false);
    const form = event.currentTarget;
    const { kind, area, message } = Object.fromEntries(new FormData(form));
    const data = { kind, area: area ?? 'other', message: typeof message === 'string' ? message.trim() : '', context };
    const payload = JSON.stringify(data);
    if (attempt.current?.payload !== payload) attempt.current = { payload, id: crypto.randomUUID() };

    setPending(true);
    try {
      await accountRequest('/api/beta/feedback', { ...data, requestId: attempt.current.id });
      attempt.current = null;
      clearContext();
      form.reset();
      setSent(true);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPending(false);
    }
  }

  return <form className={'account-form ' + styles.form} method="post" action="/api/beta/feedback" onSubmit={submit}>
    <div className={styles.filters}>
      <label>Type
        <select name="kind">{Object.entries(feedbackKinds).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
      </label>
      {!context && <label>Area
        <select name="area" defaultValue="other">
          {Object.entries(feedbackAreas).map(([key, name]) => <option value={key} key={key}>{name}</option>)}
        </select>
      </label>}
    </div>
    {context && <p className="account-notice">This report includes a gameplay reference.{' '}
      <button className="text-button" type="button" onClick={clearContext}>Remove reference</button></p>}
    <label>Message
      <textarea className={styles.message} name="message" required minLength={10} maxLength={1500}
        rows={6} aria-describedby="beta-message-help"/>
    </label>
    <p id="beta-message-help" className="subheading">For bugs, include the steps and what happened. Keep passwords, codes and personal information out of the message.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {sent && <p className="account-notice" role="status">Thanks, your message was sent to the beta team.</p>}
    <button className="primary" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send message'} <Send size={17}/></button>
  </form>;
}
