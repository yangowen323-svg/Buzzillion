# Buzzillion private deployment

Phase 9 uses verified Phase 8 commit `8e89626a7b1c6ebe8309b9566887cf0121442b2d` as its base. Keep The First Bloom unscheduled and Ranked reset at 0% during infrastructure verification.

## Repository and environments

The dependency order is [#8](https://github.com/yangowen323-svg/Buzzillion/pull/8), [#9](https://github.com/yangowen323-svg/Buzzillion/pull/9), [#10](https://github.com/yangowen323-svg/Buzzillion/pull/10), [#11](https://github.com/yangowen323-svg/Buzzillion/pull/11), [#12](https://github.com/yangowen323-svg/Buzzillion/pull/12), [#13](https://github.com/yangowen323-svg/Buzzillion/pull/13), then Phase 9. Each dependent PR starts at the previous reviewed head. After owner approval, merge #8 into main with a merge commit, retarget #9 to main and reverify its diff and CI, then repeat through Phase 9. Keep stacked branches until their dependents are retargeted. Confirm the consolidated tree matches the reviewed Phase 9 tree. Squash or rebase merges require an explicit restack and equivalent-tree verification.

Use local Supabase for development. Use a separate Supabase project and stable HTTPS app origin for staging. Assign the public production settings separately when the owner approves launch. Keep preview deployments on the staging project. Vercel Git deployments are disabled in `vercel.json`. A project owner can manually deploy the reviewed branch as a preview after configuring its environment. Production deployment requires a separately approved revision from the configured production branch. Builds and deploys take no database migration action. [Vercel environments](https://vercel.com/docs/deployments/environments) · [Vercel Git configuration](https://vercel.com/docs/project-configuration/git-configuration)

## Supabase setup

1. Record the existing migration ledger with `supabase migration list --linked`. Rehearse the ordered migrations on a disposable project and take a restorable backup of any existing staging data. The migration progression begins at `20261128000100_accounts.sql`. Phase 9 adds review and feedback (01400), question selection history (01450), empirical rarity (01500), and achievements and cosmetics (01600), in that order.
2. Link the intended staging project with `supabase link --project-ref <staging-project-ref>` from a trusted operator workstation. Review `supabase db push --dry-run`, then apply the reviewed migration set using `supabase db push`. Confirm migration history, service-only RPC access, role grants, and row-level security. Keep the privileged key in server environment settings.
3. In Auth, configure the exact staging URL as Site URL. Allow `<origin>/auth/callback` and `<origin>/auth/callback?flow=recovery`. Install the templates in `supabase/templates`. Use verified email and configure an approved SMTP service or Send Email hook before testing external members, and exercise a new account and password reset in a fresh browser. The app uses the canonical configured origin for email links and requires confirmation at `/auth/confirm` before consuming email tokens. Redeem a beta invitation in the browser before following verification and reset links. For Google, configure provider callback and return URLs, then enable the feature explicitly.
4. Enable Anonymous Sign-Ins only when guest multiplayer is enabled and provider rate controls have been reviewed. Manage direct provider signup separately from app registration. The app invitation cookie gates Buzzillion routes. It does not configure the Supabase Auth signup endpoint. For a closed cohort, disable direct email signup at Supabase and provision accounts using an authorized operator workflow. Treat provider abuse protection as a staging gate.
5. Confirm `public.mp_signals` is in `supabase_realtime`. It publishes room invalidations to authorized players. Check with two isolated clients and verify both delivered events and polling recovery during a connection interruption.
6. After creating the operator's verified profile, insert its UUID into `public.season_admins(user_id)` from a privileged database session. Verify that the owner can view the administration page and that other accounts cannot. Leave the first season unscheduled.

[Supabase production checklist](https://supabase.com/docs/guides/deployment/going-into-prod) · [Supabase CLI](https://supabase.com/docs/reference/cli/introduction) · [Anonymous users](https://supabase.com/docs/guides/auth/auth-anonymous)

## Vercel setup

Select Next.js and Node.js 24.x. Use standard `npm ci` and `npm run build`. Use the staging project's settings in Preview, with an explicitly configured stable origin for authentication. A hostname alias or preview URL must match the configured origin for origin-protected mutations and callbacks. Keep a stable protected staging hostname and validate the entire Auth flow there. Put the server runtime close to the database where the hosting configuration permits. No server-side PostgreSQL connection pool is created by the Next.js app. It uses Supabase's HTTPS Auth and Data APIs, while the browser connects to room signals using the publishable key and its own session. [Node.js on Vercel](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) · [Vercel environment variables](https://vercel.com/docs/environment-variables)

| Setting | Stage and production value |
| --- | --- |
| `BUZZILLION_APP_ORIGIN` | Exact HTTPS origin, with no trailing slash, path, query, or wildcard. |
| `SUPABASE_URL` | Project HTTPS API origin. |
| `SUPABASE_PUBLISHABLE_KEY` | The publishable key for that project. |
| `SUPABASE_SERVICE_ROLE_KEY` | The server-only Supabase secret or legacy service-role key. |
| `DAILY_CHALLENGE_SEED` | Stable independent secret of at least 32 characters. |
| `BUZZILLION_RETIRED_QUESTIONS` | Optional comma-separated question IDs to exclude from newly selected decks. |
| `BUZZILLION_QUESTION_REVIEWERS` | Set to `2` (default) to require a different publishing reviewer after verification. A deliberately single-admin environment may use `1`. |
| `BUZZILLION_BETA_ACCESS` | `required` on hosted deployments. |
| `BUZZILLION_REGISTRATION_OPEN` | `false` for a closed cohort. Configure provider Auth separately. |
| `BUZZILLION_MAINTENANCE_MODE` | `true` to pause access while preparing or repairing a deployment. |
| `BUZZILLION_DISABLED_FEATURES` | Optional comma-separated values from `multiplayer,daily,seasons,cosmetics`. |
| `BUZZILLION_GOOGLE_AUTH` | Defaults to false. Enable only after provider and callback verification. |
| `BUZZILLION_TRUSTED_IP_HEADER` | Optional proxy-owned single client-IP header. Standard Vercel deployments can use `x-forwarded-for`. Review the actual proxy chain before setting it. |

Run `node scripts/create-daily-seed.mjs` locally to create the owner-readable, ignored `.env.daily-seed` without rendering the secret. Transfer the value to the staging secret setting using the provider UI or an approved secret manager. Use a separate seed for a separate environment, and retain it across ordinary deploys. Keep all privileged values out of Git and shell transcripts. [Vercel request headers](https://vercel.com/docs/headers/request-headers)

Verify the generated deployment using [PRODUCTION_CHECKLIST.md](PRODUCTION_CHECKLIST.md) and [BETA_TESTING.md](BETA_TESTING.md). Use [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) for rollback and recovery.

## Manual preview verification

From the reviewed checkout, link the approved Vercel project with `vercel link`. Use the owner-configured Preview environment and run `vercel deploy` without the production flag. Open the configured stable staging hostname and confirm the invitation gate and `/api/health` before using any real tester accounts. Exercise the protocol in [BETA_TESTING.md](BETA_TESTING.md) with an isolated test cohort. This repository does not apply hosted migrations or issue owner invites from CI.

Allow existing Classic matches to finish before replacing a Phase 7 staging deployment. Its in-flight Classic sessions are process-local and cannot be transferred to the new database session table. Saved results and player progression survive the upgrade.

Review the question release and moderation access in the staging app, and assign a second verified administrator before using the default review workflow. Keep private previews excluded from search using the proxy response header, site metadata and `/robots.txt`. Review content attribution, fan-project branding and the legal drafts before authorizing public indexing or a public deployment. Empirical samples begin with real eligible matches. Inspect and publish rarity versions using the trusted operator workflow in [empirical rarity](docs/empirical-rarity.md).
