import { PublicMatchmaking } from '@/components/public-matchmaking';
import { config } from '@/lib/server/supabase';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <PublicMatchmaking enabled={!!config()}/>;
}
