import { EnhancedHome } from '@/components/enhanced-home';
import { config } from '@/lib/server/supabase';

export const metadata = { title: 'Enhanced Mode | Buzzillion' };
export const dynamic='force-dynamic';
export default function Page() { return <EnhancedHome enabled={!!config()}/>; }
