import Link from 'next/link';
import { LegalPage, legalMetadata } from '@/components/legal-page';

export const metadata = legalMetadata('Terms of use');

export default function TermsPage() {
  return <LegalPage title="Terms of use" summary="The rules for joining the private beta and playing Buzzillion.">
    <section aria-labelledby="beta-access">
      <h2 id="beta-access">Access and accounts</h2>
      <p>When invitation-only access is enabled, use the invitation issued to you and keep the code private. Use your own account and keep your credentials private. Registration and individual features may be limited during the beta.</p>
    </section>
    <section aria-labelledby="fair-play">
      <h2 id="fair-play">Fair play</h2>
      <p>Follow the <Link href="/community-guidelines">Community guidelines</Link>. Play your own matches and respect the rules for timers, ranks, and rewards. Attempts to manipulate results, disrupt other players, or bypass access controls can lead to score corrections or limits on access.</p>
    </section>
    <section aria-labelledby="beta-changes">
      <h2 id="beta-changes">Changes during testing</h2>
      <p>The beta is a testing service. Features and questions may change, rooms may expire, and scores or progression may be adjusted or reset to correct errors or prepare for launch. Points, ratings, and cosmetics are for use within Buzzillion.</p>
    </section>
    <section aria-labelledby="fan-project">
      <h2 id="fan-project">Independent fan project</h2>
      <p>Buzzillion is an unofficial fan-made trivia game inspired by Bee Swarm Simulator. It operates independently of Onett, Roblox, and the community reference sites. Game names and other third-party material belong to their respective rights holders.</p>
      <p><Link href="/attribution">See source and asset credits</Link>.</p>
    </section>
    <section aria-labelledby="terms-questions">
      <h2 id="terms-questions">Questions about the beta</h2>
      <p>Invited testers can use <Link href="/feedback">Beta feedback</Link> for ordinary bugs and suggestions. For account or privacy questions, use the private contact supplied with your invitation and see the <Link href="/privacy">Privacy policy</Link>.</p>
    </section>
  </LegalPage>;
}
