import { EnhancedHome } from '@/components/enhanced-home';
import { config } from '@/lib/server/supabase';
export const dynamic='force-dynamic';
export default function Page() { return <EnhancedHome enabled={!!config()}/>; }
