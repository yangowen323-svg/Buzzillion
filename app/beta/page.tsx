import type { Metadata } from 'next';
import Link from 'next/link';
import { BetaFrame } from '@/components/beta-frame';
import { BetaAdmission } from '@/components/beta-forms';
import { betaOptions } from '@/lib/beta/config';
import { safeBetaReturn } from '@/lib/beta/paths';

export const metadata: Metadata = { title: 'Private beta | Buzzillion', robots: { index: false, follow: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const beta = betaOptions();
  const destination = safeBetaReturn((await searchParams).next);
  return <BetaFrame title="Enter the private beta">
    {!beta ? <p className="subheading">Invitation access is temporarily unavailable.</p>
      : beta.required ? <>
        <p className="subheading">Use the code from your invitation to enter. You can sign in to a player account after joining.</p>
        <BetaAdmission destination={destination}/>
      </> : <>
        <p className="subheading">This local build is open without an invitation.</p>
        <Link className="primary account-spaced" href="/">Continue to Buzzillion</Link>
      </>}
  </BetaFrame>;
}
