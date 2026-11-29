import { AuthForm } from '@/components/auth-form';
import { registrationOpen } from '@/lib/beta/config';
import { config } from '@/lib/server/supabase';

export const metadata = { title: 'Create an account | Buzzillion' };
export const dynamic = 'force-dynamic';
export default function Register() {
  const setup = config();
  const registration = registrationOpen();
  return <AuthForm mode="register" enabled={!!setup} google={setup?.google && registration} registration={registration} />;
}
