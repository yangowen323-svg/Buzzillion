import Link from 'next/link';
import { LegalPage, legalMetadata } from '@/components/legal-page';

export const metadata = legalMetadata('Community guidelines');

export default function CommunityGuidelinesPage() {
  return <LegalPage title="Community guidelines" summary="Keep play fair and make room for other Bee Swarm fans.">
    <section aria-labelledby="respect-others">
      <h2 id="respect-others">Respect other players</h2>
      <p>Choose a display name that is suitable for a shared room. Harassment, threats, hate speech, impersonation, and spam are grounds for restricting access.</p>
    </section>
    <section aria-labelledby="play-fairly">
      <h2 id="play-fairly">Play fairly</h2>
      <p>Play your own matches. Keep official Daily answers private while the challenge is live. Avoid automated play, match fixing, and intentional manipulation of scores, ranks, or rewards. If a result looks wrong, report it.</p>
    </section>
    <section aria-labelledby="keep-info-private">
      <h2 id="keep-info-private">Keep private information out of play</h2>
      <p>Use display names that leave out contact details and other identifying information. Share private room codes only with intended players. Keep account credentials and beta invitation codes private.</p>
    </section>
    <section aria-labelledby="community-reporting">
      <h2 id="community-reporting">Report a problem</h2>
      <p>Invited testers can use the <Link href="/feedback">private beta feedback form</Link> for bugs, suggestions, or conduct concerns. Give the mode, approximate time, and a short description. Keep passwords, invitations, and other players’ personal information out of the report.</p>
      <p>For a vulnerability or a sensitive issue, use your invitation’s private contact method. The operator can limit access or void results to address abuse.</p>
    </section>
  </LegalPage>;
}
