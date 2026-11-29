import type { Metadata } from 'next';
import { BetaFrame } from '@/components/beta-frame';
import { BetaFeedback } from '@/components/beta-forms';
import { betaOptions } from '@/lib/beta/config';

export const metadata: Metadata = { title: 'Beta feedback | Buzzillion', robots: { index: false, follow: false } };

export default function Page() {
  return <BetaFrame title="Beta feedback" home="/">
    {betaOptions()?.required ? <>
      <p className="subheading">Tell the Buzzillion team about a problem or share an idea from the private beta.</p>
      <BetaFeedback/>
    </> : <p className="subheading">Feedback is available while invitation-only beta access is enabled.</p>}
  </BetaFrame>;
}
