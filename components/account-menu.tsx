'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, UserRound } from 'lucide-react';
import type { Viewer } from '@/lib/account/contracts';
import { accountRequest } from './account-client';

export function AccountMenu({ enabled }: { enabled: boolean }) {
  const [viewer, setViewer] = useState<Viewer>();
  const [failure, setFailure] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void accountRequest<Viewer>('/api/account/data', undefined, controller.signal).then(setViewer, () => {
      if (!controller.signal.aborted) setFailure(true);
    });
    return () => controller.abort();
  }, [enabled]);
  const signed = viewer?.state === 'account';
  const onboarding = viewer?.state === 'onboarding';
  return <details className="account-menu" ref={details} onKeyDown={event => {
    if (event.key === 'Escape' && details.current) {
      details.current.open = false;
      details.current.querySelector('summary')?.focus();
    }
  }}>
    <summary className="icon-button" aria-label="Account"><UserRound size={17} /><ChevronDown size={12} /></summary>
    <div className="account-popover">
      {signed ? <>
        <p className="account-name">@{viewer.profile.username}</p>
        <Link href="/profile">Profile</Link><Link href="/history">Match history</Link>
        <Link href="/achievements">Achievements</Link><Link href="/enhanced#enhanced-progress">Enhanced progress</Link>
        <Link href="/season">Season and missions</Link><Link href="/cosmetics">Customize profile</Link>
        <Link href="/account/settings">Account settings</Link>
      </> : onboarding ? <Link href="/profile">Finish account setup</Link> : <>
        <Link href="/login">Sign in</Link><Link href="/register">Create account</Link>
        <small>{!enabled || failure || viewer?.state === 'offline' ? 'Accounts are offline' : viewer ? 'Playing as a guest' : 'Checking account…'}</small>
      </>}
    </div>
  </details>;
}
