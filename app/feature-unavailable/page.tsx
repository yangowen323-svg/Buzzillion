import type { Metadata } from 'next';
import Link from 'next/link';
import { BetaFrame } from '@/components/beta-frame';

export const metadata: Metadata = { title: 'Feature temporarily unavailable | Buzzillion', robots: { index: false, follow: false } };

export default function Page() {
  return <BetaFrame title="This feature is temporarily unavailable" home="/">
    <p className="subheading">You can return to the lobby and play Classic.</p>
    <Link className="primary account-spaced" href="/">Back to the lobby</Link>
  </BetaFrame>;
}
