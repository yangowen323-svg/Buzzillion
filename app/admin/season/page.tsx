import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SeasonAdmin } from '@/components/season-admin';
import { isSeasonAdmin } from '@/lib/server/seasons';
import { config, currentUser, database } from '@/lib/server/supabase';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Season administration — Buzzillion', robots: { index: false, follow: false } };

export default async function SeasonAdminPage() {
  if (!config()) notFound();
  const request = new Request(new URL('/admin/season', process.env.BUZZILLION_APP_ORIGIN));
  const user = await currentUser(request).catch(() => null);
  if (!user || user.is_anonymous || !await isSeasonAdmin(database(true), user.id).catch(() => false)) notFound();
  return <SeasonAdmin />;
}
