# Buzzillion architecture

Buzzillion runs as a Next.js App Router application with React, TypeScript, Tailwind CSS, Framer Motion, Lucide and Zod. Classic uses a Node.js route handler and the Phase 1 game state machine.

| Area | Code | Responsibility |
| --- | --- | --- |
| Knowledge model | `lib/wiki/knowledge.ts`, `lib/wiki/normalize.ts` | Validate facts, evidence, aliases, statuses, and typed relationships. |
| Revision ingestion | `lib/wiki/mediawiki.ts` | Check robots policies, fetch MediaWiki revision metadata, throttle requests, retry transient failures and stage changed revisions. |
| Generation | `lib/wiki/templates.ts`, `lib/wiki/generate.ts` | Apply coverage-gated predicates, audit candidates, assign provisional weights and validate reproducible snapshots. |
| Data and CLI | `data/wiki/`, `scripts/wiki.ts` | Hold the reviewed corpus and versioned bank. Import, refresh, generate, validate, review stats and export. |
| Bank and selection | `lib/server/wiki-bank.ts`, `lib/server/question-repository.ts` | Load the private bank, reject stale entries, fall back locally and sample without replacement. |
| Classic authority | `lib/game/engine.ts`, `lib/server/sessions.ts`, `app/api/classic/route.ts` | Manage rounds, answer validation, deadlines, transitions and public projections. |
| Browser | `components/buzzillion.tsx`, `lib/progression.ts` | Render the existing game, filters, settings, and local progression. |

## Knowledge and publication

Each normalized entity has a stable ID, a kind, canonical name, aliases, verification status and references to named evidence. Each evidence record contains an HTTPS URL, publisher, retrieval timestamp, reuse classification and optional revision ID. Normalization validates foreign keys by kind, rejects duplicate IDs and deduplicates equivalent aliases within each entity. Relationships point to ability and gifted-bonus records, fields, drops, recipe ingredients, quest givers and rewards.

Coverage flags declare the exact group or relationship whose answer set has been reviewed. For example, a field predicate runs against the 17 main mountain fields. A recipe predicate uses the item IDs in the reviewed ingredient list for its named piece of equipment. Quest templates check that every expected ordinal is present exactly once. Unverified or obsolete records prevent a candidate that relies on them from publishing. Evidence older than one year relative to the requested UTC as-of date is rejected, as is evidence from the future relative to that date.

Templates derive answers by predicate, require at least two distinct canonical answers and retain provenance for the underlying scope, conditions and answers. Duplicate IDs, normalized prompt text, and identical answer sets are suppressed. This conservative policy can suppress two related prompts that happen to have identical answers in the current data. The versioned snapshot carries the input hash and a rejection ledger. The validator regenerates the expected snapshot and compares every field. Generated rarity weights use a stable answer order derived from question and answer IDs, and remain explicitly provisional.

## Online refresh and offline workflow

Online refresh is CLI-only and talks to the fixed Fandom origin through the documented MediaWiki Revisions API. It reads robots rules before requesting the API, honors the longest matched path rule, checks the configured crawl delay and spaces requests by at least 1.5 seconds. It identifies the importer and needs a contact email. It sends `maxlag=5`, makes sequential requests, observes `Retry-After`, limits response size and retry count, and stops on persistent denials without fetching HTML as a fallback.

A 24-hour local cache avoids redundant checks. Uncached or stale page titles are checked in batches of 20. Unchanged revisions refresh their check timestamp. Changed revisions are fetched by pinned revision ID and staged in `.wiki-cache/fandom-revisions.v1.json` with timestamps and content hashes. The importer records a review marker and keeps prior cache entries when access fails. Wiki revisions may contain wikitext, transclusions, or Lua. Editorial review converts the relevant facts to the checked schema and marks complete scopes before publication. Live page text is never executed or shipped. Only verified factual data enters the published bank.

## Classic lifecycle and data protection

The server reads the packaged snapshot once per process from `data/wiki/questions.v1.json`. It checks the schema, excludes questions backed by stale evidence, and uses the unchanged seed bank if fewer than seven valid questions remain or loading fails. The build traces the snapshot as a server file. It lives outside `public/` and is imported by neither the UI nor middleware. Gameplay has no path to the ingestion client.

A start request validates category and difficulty preferences, chooses seven distinct prompts, and opens a 25-second deadline. Ranking gives priority to both filter matches, then category, then difficulty. Ties favor categories and difficulty levels used less in the match. The session owns the questions for all seven rounds. Stale revisions return the current public state without applying an action twice.

Before a reveal, the public view includes only the current prompt, ID, category and difficulty. After a round, it shows that round’s canonical accepted answers, points and one source link. Future-round selection, aliases, internal provenance and bank data remain server-side. Lower provisional weights earn more points. The existing normalizer handles case, accents, spaces, most punctuation and meaningful plus signs.

Sessions live in one process, expire after 30 minutes of inactivity or 24 hours total, and have a 2,000-session cap. Process restarts end in-flight matches. Multi-instance deployment and future competitive modes will need a shared store, atomic revisions and abuse controls.


## Accounts, data boundaries and persistence

- The app uses the Supabase SSR client inside Next.js request handlers. Session and PKCE cookies are HttpOnly, SameSite Lax and Secure on HTTPS. Verified identity is fetched from Supabase Auth before private data access. The app origin must match the configured origin for account writes, and callbacks use fixed redirect destinations. The deletion and password-change endpoints require a user-bound, server-signed recent-login cookie valid for 10 minutes.
- The public profile uses an anonymous client and a PostgreSQL column grant for username, avatar, join date and visibility. Only opted-in rows are visible. The authenticated client has owner-only read policies for private rows and profiles. Client roles have no write privileges. Auth email remains with Supabase Auth. User ID, contact email, history and stats never appear in the public profile response.
- Auth signup reserves no handle until email confirmation. The app validates usernames and PostgreSQL enforces uniqueness. Profile, preference, import and delete writes run through validated server handlers using the server-only privileged client. Foreign keys cascade deletion from the Auth user. Guest history is purposefully isolated, capped and safe to reimport.
- Classic scopes its process-local state to an HttpOnly browser identifier. It binds verified ownership at match start and rechecks the authenticated owner before committing results. The bank, deadlines, round transitions, score and result fields remain server-owned. The browser sends guesses and revision numbers.
- The service-only `record_classic` Postgres function validates the summary, inserts a unique match ID, locks the owner aggregate row and updates lifetime, category and streak counters. It grants achievement rows in the same transaction with a unique owner-and-key constraint. Migration `20261128000200` adds an optional match foreign key and a service-only `record_classic_rewards` RPC. Classic can retrieve the same unlock receipt after a retry while the original boolean RPC remains compatible. Legacy award timestamps are preserved. Backfilled awards use the migration time and have no originating match. The collection derives progress from owner-only totals and category rows. The app coalesces concurrent writes in one process. PostgreSQL protects replayed writes across transactions. A database error leaves a pending result available for retry.
- The minimum qualifying result has one correct answer. Awarded XP equals 20 completion XP plus 5/7/10/13/16 per correct answer from Beginner through Endgame plus one XP per 20 points. Level N starts at `50 × (N−1) × N` XP. Titles start at levels 1, 3, 6, 10, 15 and 21. The configurable weights are in `lib/account/progression.ts`. Achievement thresholds are versioned in SQL and the matching display catalog is in TypeScript.
- Auth, callbacks, gameplay, and owner reads, writes and exports have bounded process-local limiters. Auth adds per-email/action throttles, configurable trusted IP limits and Supabase provider limits. Gameplay has a per-browser start and guess budget and per-account start budget. The app stores hashes of rate-limit keys in memory and records no raw guesses or network identifiers in PostgreSQL.
- The free-tier implementation has no worker or durable retry queue. Process replacement can lose an unfinished match or a pending result. Multi-instance rate limiting, durable in-flight games and load tests against hosted Supabase are future work. Completed committed matches persist. Recent history uses stable timestamp-and-ID ordering with numbered pages. New matches may shift older entries between pages.


## Private multiplayer

Phase 4 adds room, membership, round, accepted-answer, version signal, and request rate tables. `mp_rooms` owns phase, round, deadline, settings and the version. A room lock serializes transitions, capacity checks, host migration and submissions. All deadlines and presence windows come from the PostgreSQL clock. The countdown only exposes a timer. Each active round exposes its own prompt and submission status. Private canonical lookup data and weights never enter the room API or Realtime stream. After closure, the room returns the submitted canonical choices, round scores, and standings.

The trusted Next.js route checks the request origin and Supabase Auth claims before invoking service-only RPCs. Temporary guests use Supabase anonymous identities. The six-character invite is a random capability paired with membership checks, a join rate limit, and an indistinguishable refusal for unavailable rooms. Router memory limits provide an early defense. Database limits govern room entry and per-round guessing across processes. An accepted answer has a unique room, round and player key. Version checks reject stale host settings and starts. Player IDs exposed to room peers are random per-room IDs, independent of Auth IDs.

`mp_signals` contains only a room UUID and its version. A membership RLS policy gates Supabase Postgres Changes to active room members. Each browser receives its own short-lived Supabase access token over the same-origin endpoint to subscribe, and keeps it in memory. The SSR refresh token remains in the HttpOnly cookie. On notifications and periodic fallback polls, clients re-read the authorized snapshot. Duplicate or stale invalidations do not own a state transition. While a room is empty, the next authorized request processes an overdue phase once. Production multiplayer has no process-local room, timer, or scoring state.

At final transition, the database inserts one verified result per account and room, computes private multiplayer aggregates, and writes the daily XP ledger atomically. Qualification checks existing server-authoritative Classic activity. The multiplayer transaction leaves Classic achievements, level, streaks, rankings and other counters unchanged. Rooms and private round data expire after two hours, or 30 minutes after completion. Durable verified results are retained independently of ephemeral room records and are removed with the account through foreign-key cascades. Guest results live only in the room. Spectators occupy a seat and cannot submit answers.

The local integration fixture runs the production Next.js HTTP routes and both isolated browser identities against real PGlite PostgreSQL RPCs behind an Auth and PostgREST stub. Hosted Realtime, multi-connection PostgreSQL contention, Supabase Auth limits and hosted latency remain deployment checks.

## Phase 5 · Matchmaking and rating

- PR #8 (achievement progress) and PR #9 (private multiplayer) were open when Phase 5 branched. The Phase 5 branch includes their verified commits through `4a269e8a2b77f86dff0be89f7680f20edbfde99e` and its PR is stacked on the private multiplayer branch.
- The queue routes validate input and Supabase identity, verify email ownership for registered participants, and apply persisted actor limits. PostgreSQL takes a transaction-scoped advisory lock across ticket updates, assignment, expiry, acceptance and launch. A per-account primary key prevents simultaneous public entries. Ticket and offer UUIDs scope mutation retries to the current search or offer. Queue status survives new Next.js workers and database reconnects. An active room restores from the existing member-scoped room endpoint.
- Public rooms are tagged Casual or Ranked in `mp_rooms`. The queue launch transaction allocates members and seven private questions, then enters the Phase 4 countdown. The room RPC gates membership and disables host operations and invite-code joins for public rooms. It calls the existing timer, answer and scoring implementation. Realtime publishes the existing RLS-scoped room version; queue status polls separately.
- `rank_matches` is an idempotency ledger for competitive settlement. `rank_results` holds each player's score, before/after rating and placement, and `rank_pairs` holds signed transfers and recent-pair eligibility. The Phase 4 room lock and stable rating-row locks guard scoring, rating, cooldown and the final transition in one transaction. Private XP and Classic progression still use their existing ledgers. No public mode modifies either.
- Leaderboard RPC access stays server-only. Queries use metric indexes and a public-profile join, return public board values only, and calculate shared ranks before applying username search. Private ranked history is owner-scoped with RLS and included in account export. Account deletion cascades identity-linked rows. Ranked summaries, private multiplayer statistics and Classic progression have separate records.

## Phase 6 · Enhanced Mode

- Phase 6 is stacked on Phase 5 PR #10 at `ebcf4c6e14af5a68afdc4c32788322ef1c4145d0`. It extends the shared room lifecycle with a private room setting, a dedicated Casual queue, and one-member Solo rooms. Classic uses its existing route and state machine.
- The server draws the deck and persists question data under the room ID. Enhanced snapshots balance settings when the first question opens and freezes the selected three-ability loadout before play. PostgreSQL checks phase, room membership, deadline, loadout, rate, cooldown, and remaining energy using the existing room transaction lock.
- An activation is unique by request ID and by player, round, and window. Its receipt makes a retry idempotent. Haste changes one player's deadline. Inspire reveals one letter only to the activating member. The room continues until every active player has submitted or reached their individual deadline. Once closed, one score row per player and round records rarity, ability points, streak points, and energy earned. Conversion settles on the final reveal and appears in final standings.
- Player-facing data comes from membership-scoped projections. The new tables and functions use service-role grants and RLS. Verified result, achievement, and daily reward writes share the final room transaction. Profile row locks in user-ID order serialize grants across rooms and account deletion cascades through Enhanced records. The owner export includes the loadout, summary, achievements, and full match history.

## Phase 7 · Seasonal progression

Phase 7 is stacked on Phase 6 [PR #11](https://github.com/yangowen323-svg/Buzzillion/pull/11) at `9766a9fe958ecf96f4f3292e6cc8bd1e0907d826`. It adds migrations 006–010 and targets the Phase 6 branch while the dependency PRs are open.

| Authority | Transaction and projection |
| --- | --- |
| Seasons | Versioned schedules, immutable active track configuration, an idempotent XP ledger, and one grant per account/season/level. Rollover snapshots XP and Ranked results before applying an opted-in soft reset. Both write paths and due reads share a PostgreSQL advisory lock. |
| Daily Challenge | Server-only HMAC selection pins the deck by UTC date. Owner-scoped attempt rows and partial uniqueness authorize one official score. Only the live prompt, public standings, and the owner's result are projected. The attempt clock decides deadlines and Daily date. The seasonal acceptance clock decides XP cutover. |
| Missions | UTC window assignments snapshot definition versions. Settlement upserts owner counters and an immutable completion timestamp. Each completion has a deterministic XP event key. Repeated practice and unqualified room results have no event producer. |
| Game integration | Classic keeps its lifetime result and achievement receipt. Phase 7 wraps its verified settlement with a deduplicated gameplay event. The existing multiplayer settlement still owns scoring. A results trigger consumes accepted answers, room participation and integrity flags, and server-recorded ability effects. |
| Cosmetics | Catalog definitions are static art and persistent enablement metadata. The owner receives stable grant rows and one validated equip slot per category. Public profile rendering fetches equipped display items after checking visibility. Account export and deletion include the owner’s retention records. |
| Administration | The app checks current verified Auth and the database admin role before forwarding strict commands. Mutation RPCs independently check administrator membership. Configuration changes and reward transactions are visible only to administrators. |

At settlement, Ranked and Phase 7 reach the season gate before changing rating, profile progress, or reward rows. UTC boundaries receive a single acceptance timestamp under that gate. An on-time Daily result preserves its original date for the official score and that date’s missions. Its seasonal XP is credited to the season that accepts the settlement.
- The beta serializes matchmaking through one transaction lock and computes exact global ranks over the public eligible set. Measure both before expanding to larger traffic. Shared database state supports multiple application processes. Hosting still needs a verified Supabase Auth and Realtime deployment.

## Phase 8 · Private deployment boundary

Vercel runs request-scoped Next.js handlers and a proxy that applies beta access, maintenance, feature controls, and per-response security headers. Authenticated and guest hosted Classic use protected database sessions, revision checks, and replay-safe results. Private, Casual, Ranked, Enhanced, and Daily continue to store game authority in PostgreSQL. Each request can advance expired phases. Realtime signals invalidate room views and polling provides recovery.

Connection keys and the Daily seed live in server configuration. The browser receives a publishable Supabase key and its own session only when room Realtime is configured. Direct profile access is restricted to the owner. The application serves public-profile fields using visibility-checked server projections behind the beta boundary. Runtime health checks and structured event records avoid exposing credentials, answers, and player input.

GitHub Actions verifies clean and upgraded PostgreSQL schemas, the production build boundary, owned state transitions, and browser regression. Hosting configuration and migration application are separate operator actions. See [DEPLOYMENT.md](DEPLOYMENT.md).

## Phase 9 · Question releases and game integrity

Version-controlled fact snapshots drive deterministic generation. The server loads an approved v2 release only when its digest matches the committed validation manifest, then falls back to the original reviewed v1 snapshot. Classic retains its original seed fallback. The administrative review queue tracks immutable question ID, revision and checksum, with audited state transitions and optional independent publication review. A retirement affects new selections. Existing rooms, active Classic sessions, installed Daily decks and historical scores retain their already-frozen cards.

Hosted matchmakers read recent exposed question identifiers for the requesting actor or accepted roster. Competitive draws balance categories and difficulty in a server-side shuffled deck. Daily retains deterministic, secret-derived UTC decks and a shared official deck per date. Eligibility and version policies are resolved on the server. Browser bundles contain the display contracts and project only the current permitted prompt.

The database aggregates correct, normalized Ranked submissions with integrity and account-age gates. An operator publishes throttled, versioned rarity snapshots after observation thresholds are met. Games freeze effective weights at the start, and replay records preserve the selected answer and scoring inputs. See [empirical rarity](docs/empirical-rarity.md).

Contextual beta feedback uses signed or database-validated game context. The authorized feedback queue stores review transitions and notes in the existing administrative audit trail. New achievements use verified receipts and unlock cosmetics through the existing inventory transaction system.
