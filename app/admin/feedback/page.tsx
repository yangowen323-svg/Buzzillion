import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FeedbackReview } from '@/components/feedback-review';
import { canViewReview } from '@/lib/server/review-admin';

export const metadata: Metadata = { title: 'Beta feedback review | Buzzillion', robots: { index: false, follow: false } };

export default async function Page() {
  if (!await canViewReview('/admin/feedback')) notFound();
  return <FeedbackReview />;
}
