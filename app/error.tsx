'use client';

import Link from 'next/link';
import { AccountFrame } from '@/components/account-frame';

export default function RouteError({ reset }: { reset: () => void }) {
  return <AccountFrame>
    <section className="panel player-panel recovery-panel" aria-labelledby="route-error-title">
      <h1 id="route-error-title">This page didn’t load</h1>
      <p className="subheading">Retry the request or return to the Classic lobby.</p>
      <div className="competitive-actions"><button className="primary" onClick={reset}>Try again</button><Link className="secondary" href="/">Return to lobby</Link></div>
    </section>
  </AccountFrame>;
}
