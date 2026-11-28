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
