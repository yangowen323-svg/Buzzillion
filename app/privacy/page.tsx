import Link from 'next/link';
import { LegalPage, legalMetadata } from '@/components/legal-page';

export const metadata = legalMetadata('Privacy policy');

export default function PrivacyPage() {
  return <LegalPage title="Privacy policy" summary="How Buzzillion uses account, gameplay, browser, and private beta information.">
    <section aria-labelledby="data-used">
      <h2 id="data-used">Information used to run Buzzillion</h2>
      <ul>
        <li><strong>Account.</strong> We use your email, account ID, sign-in and verification details, chosen username, avatar, and preferences to operate your account. Email and password requests go to Supabase Auth for registration, sign-in, and recovery.</li>
        <li><strong>Play.</strong> We process submitted answers, round and match activity, display names you choose for rooms, scores, ratings, and progression. Verified account play can save match history, achievements, missions, season progress, and cosmetic ownership or equipment. Guest online play may use a browser or anonymous session identifier.</li>
        <li><strong>Beta access and feedback.</strong> Invitation and access records use hashed codes or session identifiers, expiry, and redemption counters. We save your feedback message with its report type, area, submission time, and beta session reference. Share only details needed to understand your report.</li>
        <li><strong>Operations.</strong> Service monitoring records event timestamps and failure categories. Abuse prevention checks may use hashed keys derived from your account, browser, or an IP address supplied by a trusted proxy. Hosting and authentication providers may retain their own request records.</li>
      </ul>
    </section>
    <section aria-labelledby="profile-visibility">
      <h2 id="profile-visibility">Profile visibility and multiplayer</h2>
      <p>Profiles start private. Making your profile public allows others to see your username, avatar, and displayed profile statistics. Eligible results can appear in public daily, ranked, and season standings. Participants in a room can see player display names and match information even when a player’s profile is private.</p>
      <p>You can change visibility in <Link href="/account/settings">Account settings</Link>. Players may keep copies of information you have shared with them.</p>
    </section>
    <section aria-labelledby="browser-storage">
      <h2 id="browser-storage">Cookies and storage on your device</h2>
      <p>Cookies support sign-in, recent authentication, invite-only access, and resuming guest play. Beta access is separate from a Buzzillion account. A beta access cookie can last up to 30 days and access can end sooner.</p>
      <p>Browser storage keeps sound and motion preferences, Classic history, guest Enhanced loadouts, and private room reconnect details. You can import up to 100 local matches into a private account archive. Use your browser settings to clear this data or its cookies.</p>
    </section>
    <section aria-labelledby="data-retention">
      <h2 id="data-retention">Retention, export, and deletion</h2>
      <p>Verified progress and imported history stay tied to your account until deletion or removal by the operator. In hosted play, Classic sessions expire after 30 minutes of inactivity or 24 hours from creation. Expired multiplayer rooms and Daily practice records are eligible for cleanup as the game runs.</p>
      <p>Saved Classic and completed multiplayer account records can retain accepted answers and scoring inputs to reproduce scores. Eligible Ranked answers can contribute to aggregate rarity statistics. Snapshot publication removes account-linked observations more than 90 days old. Account deletion removes those observations and scoring records, while aggregate snapshots remain available for historical scoring.</p>
      <p>In <Link href="/account/settings">Account settings</Link>, you can download an account export or request deletion after signing in again. Deletion removes the active account and linked player records. Backups, operational or audit records, and shared match records may follow separate retention schedules. Use browser settings to remove device data separately.</p>
      <p>Beta feedback is reviewed manually with a 90-day review target. Backup, provider log, and support retention settings are subject to operator review before launch.</p>
    </section>
    <section aria-labelledby="service-providers">
      <h2 id="service-providers">External services</h2>
      <ul>
        <li><strong>Supabase</strong> provides authentication, the database, and multiplayer Realtime in connected deployments. <a href="https://supabase.com/privacy">Supabase privacy policy</a></li>
        <li><strong>Vercel</strong> is the planned hosting provider. On a Vercel deployment, web requests and hosting diagnostics are processed by Vercel. <a href="https://vercel.com/legal/privacy-notice">Vercel privacy notice</a></li>
        <li><strong>Google</strong> processes Google sign-in if that option is available and you choose it. <a href="https://policies.google.com/privacy">Google privacy policy</a></li>
      </ul>
      <p>If a separate email delivery service is configured, it processes messages sent to verify or recover accounts. When you follow a source link, you visit that publisher’s site, where its own privacy practices apply.</p>
    </section>
    <section aria-labelledby="privacy-questions">
      <h2 id="privacy-questions">Privacy questions</h2>
      <p>Use the private contact method provided with your beta invitation for privacy questions or requests that you cannot make in Account settings.</p>
    </section>
  </LegalPage>;
}
