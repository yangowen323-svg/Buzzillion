import { AuthForm } from '@/components/auth-form';
import { config } from '@/lib/server/supabase';
export const dynamic = 'force-dynamic';
export default async function Login({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const setup = config();
  return <AuthForm mode="login" enabled={!!setup} google={setup?.google} invalidLink={(await searchParams).notice === 'invalid-link'} />;
}
