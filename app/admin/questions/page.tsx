import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { QuestionReview } from '@/components/question-review';
import { canViewReview } from '@/lib/server/review-admin';

export const metadata: Metadata = { title: 'Question review | Buzzillion', robots: { index: false, follow: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string; version?: string }> }) {
  if (!await canViewReview('/admin/questions')) notFound();
  const { id, version } = await searchParams;
  const revision = Number(version ?? 1);
  const selected = typeof id === 'string' && id.length <= 120 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) &&
    Number.isInteger(revision) && revision >= 1 && revision <= 1_000_000 ? { id, version: revision } : undefined;
  return <QuestionReview key={selected ? `${selected.id}:${selected.version}` : 'all'} initialSelection={selected}/>;
}
