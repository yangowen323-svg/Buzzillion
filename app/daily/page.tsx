import type { Metadata } from 'next';
import { DailyChallenge } from '@/components/daily-challenge';
import { dailyEnabled, dailyOffline } from '@/lib/server/daily';

export const metadata: Metadata = { title: 'Daily Challenge | Buzzillion' };
export const dynamic = 'force-dynamic';

export default function Page() {
  return <DailyChallenge offline={dailyEnabled() ? undefined : dailyOffline} />;
}
