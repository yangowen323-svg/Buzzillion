'use client';

import Link from 'next/link';

export const feedbackContextStorage = 'buzzillion:beta-feedback-context';

export function FeedbackLink({ context }: { context?: string }) {
  if (!context) return null;
  return <Link href="/feedback" className="text-button" prefetch={false} onClick={() => {
    try { sessionStorage.setItem(feedbackContextStorage, context); } catch { /* General feedback remains available. */ }
  }}>Report a gameplay issue</Link>;
}
