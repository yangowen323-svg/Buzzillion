import { AuthForm } from '@/components/auth-form';
import { registrationOpen } from '@/lib/beta/config';
import { config } from '@/lib/server/supabase';

export const metadata = { title: 'Sign in | Buzzillion' };
export const dynamic = 'force-dynamic';
export default async function Login({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const setup = config();
  const registration = registrationOpen();
  return <AuthForm mode="login" enabled={!!setup} google={setup?.google && registration}
    registration={registration} invalidLink={(await searchParams).notice === 'invalid-link'} />;
}
