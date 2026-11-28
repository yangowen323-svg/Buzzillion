import { AuthForm } from '@/components/auth-form';
import { config } from '@/lib/server/supabase';
export const dynamic = 'force-dynamic';
export default function Register() {
  const setup = config();
  return <AuthForm mode="register" enabled={!!setup} google={setup?.google} />;
}
