# Private beta testing

Buzzillion's private beta is invitation-only. A beta invitation admits a browser to the site. Testers can play supported guest modes or use their separate Buzzillion accounts. A beta invitation never grants administrator access.

Keep the site private and the first season unscheduled while testing. Use a hosted staging project and its own Supabase database and origin before inviting players to the production environment. See [deployment](DEPLOYMENT.md) and [incident response](INCIDENT_RESPONSE.md) for provider setup and recovery.

## Configure beta access

| Setting | Hosted beta configuration |
| --- | --- |
| `BUZZILLION_BETA_ACCESS` | Set `required`. Vercel previews and production default to requiring an invitation. `off` is accepted only outside Vercel on native development or loopback origins. |
| `BUZZILLION_APP_ORIGIN` | Use the exact HTTPS origin that testers will visit, with no trailing slash. Use the same origin when issuing invites. |
| `BUZZILLION_REGISTRATION_OPEN` | Defaults to `false` with invitation access. Enable explicitly when testers should be able to create player accounts. |
| `BUZZILLION_MAINTENANCE_MODE` | Set `true` to pause the application. The beta entry, policy pages, health check, and feedback for admitted testers remain available. |
| `BUZZILLION_DISABLED_FEATURES` | Leave empty for all modes. To disable features, use a comma-separated list from `multiplayer,daily,seasons,cosmetics`. Multiplayer includes Private Rooms, Casual, Ranked and Enhanced because they use the same room and queue services. |
| Supabase and `DAILY_CHALLENGE_SEED` | Configure all server credentials and the stable Daily Challenge seed as described in [deployment](DEPLOYMENT.md). Review changes by applying them to staging first. |

Vercel sends the host used by the browser to the application. Issue invitations for a single configured hostname per environment. [Vercel request headers](https://vercel.com/docs/headers/request-headers#host)

The application closes email registration and the Google sign-in path when registration is off. Existing email users can still sign in and use password recovery. To close direct signup against hosted Supabase, also disable new signups in that project's Auth settings. Verify the Anonymous Sign-Ins setting and a real guest room in staging before promising guest multiplayer with signup closed. A beta invitation alone cannot grant a Supabase Auth session. [Supabase Auth settings](https://supabase.com/docs/guides/local-development/cli/config#authenable_signup)

Apply all migrations through the current version before inviting testers. Missing beta tables, invalid hosted configuration, or a failed session check prevent access. Legal information and an anonymous health response remain reachable.

## Issue, rotate and revoke invitations

Use a reviewed database-owner session with the correct Supabase project selected. Identify the UUID of a trusted operator already present in `public.season_admins`. Invite management uses that membership and writes an audit event.

Generate a fresh code and digest in a private terminal. Send only the code to the intended tester through your approved private channel. Enter only the digest into SQL. Keep the code out of links, tickets, screenshots, shell history, logs and shared terminal recordings.

```sh
node -e 'const c = require("node:crypto"); const code = c.randomBytes(32).toString("base64url"); process.stdout.write("Code "+code+"\nDigest "+c.createHash("sha256").update(code).digest("hex")+"\n");'
```

The example makes a single-use invitation that can be redeemed for three days and permits browser access for up to 30 days. Keep the returned invitation UUID for revocation.

```sql
select public.beta_issue_invite(
  '<operator-user-uuid>'::uuid,
  '<sha256-digest-of-code>',
  'https://<exact-beta-origin>',
  now() + interval '3 days',
  now() + interval '30 days',
  1
);
```

Share the base beta URL and the invitation code separately. Testers paste the code at `/beta`. Cookies stay with the browser used to redeem the code. Use the same browser for account verification and private room links, or reopen the original link after redeeming an invitation on a new browser. The invitation supports one redemption in the example and 1–25 if the operator chooses another limit. An invitation's redemption window can extend up to 90 days and its access deadline up to 180 days. Each browser session lasts up to 30 days and cannot outlive the access deadline. Issue a new code when a tester needs another browser or loses the cookie. If their original browser will no longer be used, revoke its old invitation.

```sql
select public.beta_revoke_invite('<operator-user-uuid>'::uuid, '<invitation-uuid>'::uuid);

select action, details, created_at from public.season_audit
where action in ('beta.invite.issue', 'beta.invite.revoke') order by id desc limit 50;
```

Revoking an invitation also blocks the next application request from every browser admitted by that invitation. Refresh the affected browsers to check. An already open page can still display information it received before revocation.

## Tester walkthrough

1. Open the beta URL in a clean browser context. Gameplay and direct API requests should require the invitation. Check that the policy links remain available.
2. Redeem the code, refresh, and verify that access persists. Try the same single-use code in another isolated browser. Check that a copied native/local or staging cookie cannot admit the browser to a different origin.
3. Sign in to a player account, play both a guest and a verified Classic match, then sign out of the player account. The browser should remain admitted to the beta.
4. With authorized cohort members, test multiplayer and reconnect, Casual and Ranked, an Enhanced ability, an official Daily Challenge, missions and owned cosmetics. Keep the first season unscheduled unless activation is separately approved.
5. Use **Beta feedback** from the home footer. Select a bug report or player feedback, choose an area, and describe the behavior. Use reproduction steps without adding passwords, invite codes, player emails or other personal information.
6. Turn on maintenance in staging and check that gameplay/API requests return an unavailable result. An admitted tester should still be able to send feedback. Turn maintenance off and verify access resumes.
7. Revoke the invitation and verify that a reload sends the browser back to the beta entry page. Confirm that unrelated invitations still work.

## Triage and retention

Feedback is available through a database-owner session. Reports contain the type, game area, message, creation time and opaque beta session reference. The form asks for no email address or account identifier. Review the text before sharing it, redact any personal information a tester entered, and copy only the minimum information needed for follow-up.

```sql
select id, kind, area, message, created_at
from public.beta_feedback order by created_at desc limit 100;
```

Perform a regular retention review. Delete beta feedback older than 90 days, and remove expired invitations and session records according to the query below after the investigation window.

```sql
begin;
delete from public.beta_feedback where created_at < now() - interval '90 days';
delete from public.beta_sessions where expires_at < now() - interval '30 days';
delete from public.beta_invites where access_until < now() - interval '90 days';
commit;
```

An access or feedback failure may indicate a missing migration, a mismatched application origin, or an unavailable Supabase service. Check `/api/health` and host service status. Keep access closed until validation succeeds. Do not put invite codes, cookies, or private feedback in incident logs.

## Verification scope

`npx vitest run tests/beta-access8.test.ts tests/beta-db8.test.ts` exercises the gate, registration defaults, cookie scope, origin checks, admission and revocation, rate-limit integration, feedback and database permissions. The database test uses local PGlite and verifies transactional behavior.

After a production build, run `node --import tsx tests/support/beta-smoke.mts` to check admission, feedback and revocation in Chromium using a local database fixture. If using a system browser, set `BUZZILLION_CHROMIUM_PATH` to its executable. Native multi-connection contention and a real HTTPS staging browser session require separate verification.
