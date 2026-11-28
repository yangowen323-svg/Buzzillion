import { Buzzillion } from '@/components/buzzillion';
import { config } from '@/lib/server/supabase';

export const dynamic = 'force-dynamic';
export default function Home() {
  return <Buzzillion accountsEnabled={!!config()} />;
}
