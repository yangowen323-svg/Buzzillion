import Link from 'next/link';
import { AccountFrame } from '@/components/account-frame';

export const dynamic = 'force-dynamic';

export default function ConfirmEmailLink() {
  return <AccountFrame>
    <section className="panel auth-panel" aria-labelledby="confirm-title">
      <h1 id="confirm-title">Continue with your email link</h1>
      <p className="subheading">Continue if you requested this confirmation or password reset.</p>
      <form className="account-form" method="post" action="/auth/callback">
        <button className="primary" type="submit">Continue</button>
      </form>
      <Link href="/login" className="text-button guest-link">Back to sign in</Link>
    </section>
  </AccountFrame>;
}
