import { AuthForm } from '@/components/auth-form';
import { config } from '@/lib/server/supabase';

export const metadata = { title: 'Reset password | Buzzillion' };
export const dynamic = 'force-dynamic';
export default async function ResetPassword({ searchParams }: { searchParams: Promise<{ verified?: string }> }) {
  return <AuthForm mode={(await searchParams).verified === '1' ? 'password' : 'reset'} enabled={!!config()} />;
}
