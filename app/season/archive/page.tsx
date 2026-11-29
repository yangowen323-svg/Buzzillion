import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SeasonArchiveDashboard } from '@/components/season-dashboard';
import { archivePageNumber } from '@/lib/season/contracts';

export const metadata: Metadata = { title: 'Season archive — Buzzillion' };

export default async function SeasonArchivePage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const parsed = archivePageNumber.safeParse((await searchParams).page ?? '1');
  if (!parsed.success) notFound();
  return <SeasonArchiveDashboard key={parsed.data} page={parsed.data} />;
}
