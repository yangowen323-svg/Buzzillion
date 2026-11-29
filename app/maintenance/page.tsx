import type { Metadata } from 'next';
import Link from 'next/link';
import { BetaFrame } from '@/components/beta-frame';

export const metadata: Metadata = { title: 'Temporarily unavailable | Buzzillion', robots: { index: false, follow: false } };

export default function Page() {
  return <BetaFrame title="Buzzillion is temporarily unavailable">
    <p className="subheading">Please check back later. Testers can still send feedback when the feedback service is available.</p>
    <Link className="secondary account-spaced" href="/feedback">Send beta feedback</Link>
  </BetaFrame>;
}
