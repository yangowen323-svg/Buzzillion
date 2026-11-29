import { GlobalLeaderboards } from '@/components/global-leaderboards';
import { config } from '@/lib/server/supabase';

export const metadata = { title: 'Leaderboards | Buzzillion' };

export const dynamic = 'force-dynamic';

export default function Page() {
  return <GlobalLeaderboards enabled={!!config()}/>;
}
