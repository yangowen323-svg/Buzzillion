import Link from 'next/link';
import { AccountFrame } from '@/components/account-frame';

export default function NotFound() {
  return <AccountFrame>
    <section className="panel player-panel recovery-panel" aria-labelledby="missing-page-title">
      <h1 id="missing-page-title">Page not found</h1>
      <p className="subheading">Check the address or return to the Classic lobby.</p>
      <div className="competitive-actions"><Link className="primary" href="/">Return to lobby</Link><Link className="secondary" href="/help">How to play</Link></div>
    </section>
  </AccountFrame>;
}
