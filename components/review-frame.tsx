import Link from 'next/link';
import type { ReactNode } from 'react';
import { AccountFrame } from './account-frame';

export function ReviewFrame({ view, children }: { view: 'questions' | 'feedback'; children: ReactNode }) {
  return <AccountFrame>
    <nav className="profile-nav" aria-label="Administration">
      <Link aria-current={view === 'questions' ? 'page' : undefined} href="/admin/questions">Questions</Link>
      <Link aria-current={view === 'feedback' ? 'page' : undefined} href="/admin/feedback">Beta feedback</Link>
      <Link href="/admin/season">Season administration</Link>
    </nav>
    <h1>{view === 'questions' ? 'Question review' : 'Beta feedback review'}</h1>
    {children}
  </AccountFrame>;
}
