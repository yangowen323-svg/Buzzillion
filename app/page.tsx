import { Buzzillion } from '@/components/buzzillion';
import { betaOptions } from '@/lib/beta/config';
import { config } from '@/lib/server/supabase';

export const dynamic = 'force-dynamic';
export default function Home() {
  return <Buzzillion accountsEnabled={!!config()} betaFeedback={betaOptions()?.required} />;
}
