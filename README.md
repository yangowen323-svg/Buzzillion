# Buzzillion

Buzzillion is an unofficial Bee Swarm Simulator trivia game. In Classic, answer seven questions with 25 seconds per round, retry guesses before the timer expires, and earn points based on answer rarity.

![Buzzillion Classic lobby in dark and gold](docs/images/classic-desktop.webp)

[Mobile screenshot](docs/images/classic-mobile.webp) · [Architecture](ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## Features

- **Classic trivia.** Submit an answer or alias, see scoring breakdowns, and filter by category or difficulty.
- **Offline question bank.** Play from 500 reviewed questions across ten categories and five difficulty levels. Classic also ships a fallback seed bank.
- **Guest and account play.** Keep guest progress in your browser. Optional Supabase accounts add verified match history, private-by-default profiles, XP, and streaks.
- **Private multiplayer.** Invite up to 12 players to synchronized Classic-style rooms with live standings and separate account statistics.
- **Public matchmaking and rankings.** Queue for Casual or Ranked, play placement matches and opt into five global leaderboards.
- **Seasonal progression.** Play Daily Challenges, complete rotating missions, and collect and equip 75 free cosmetics. Verified Classic, Enhanced, and account career progression offer 50 achievements.
- **Wiki tooling.** Import reviewed facts offline, refresh wiki revisions through the CLI, and generate versioned snapshots with provenance and rejection reports.

**Stack** · Next.js and React, TypeScript, Tailwind CSS, Framer Motion, Lucide, Zod, Supabase Auth and PostgreSQL, Vitest, Playwright.

Buzzillion is a fan project unaffiliated with Onett or Roblox. Bee Swarm Simulator is created by Onett. Trivia facts include per-question references to the Bee Swarm Simulator Wiki and other named community references. The project ships original interface copy and artwork. [Source access and attribution](#wiki-access-and-attribution)

## Run locally

Use Node.js 22.12 or later and npm.

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Use `npm run build` and `npm run start` for production. The package includes the generated offline bank and the original 12-question fallback. Guest Classic requires no wiki connection, paid service, AI model, or credentials.

The **Filters** control next to Play Classic lets you prefer a category and difficulty. Classic uses exact matches first, then favors the selected category, then the selected difficulty, then fills from the rest of the bank. Within each tier it favors categories and difficulty levels seen less often in the current match. If a filtered pool has seven or more questions, all seven come from that pool. A question appears at most once per match.

Generated questions have provisional weights. Hosted games can freeze a published rarity snapshot after enough verified Ranked submissions qualify. Old scores retain their original scoring inputs.

## Phase 3 · Accounts and progression

An optional Supabase project adds email/password accounts, a private player profile with statistics, paginated history, 17 achievements, and account export and deletion. Confirm your email and choose a username before starting a match you want saved. You can opt into a public link at `/players/<username>`. Public links show the username, geometric avatar and account join date, plus the competitive summary described in Phase 5. Classic details, achievements, preferences and match histories remain private.

### Configure Supabase

1. Create a Supabase project or use the local Supabase CLI with Docker. For local development run `supabase start` and use the project URL and keys from `supabase status`. The local email templates are included.
2. Apply the SQL in `supabase/migrations`. For a new local stack use `supabase db reset` to rebuild the disposable local database. For a hosted project use `supabase link --project-ref YOUR_PROJECT_REF` and `supabase db push`. Apply the achievement migration before deploying this version. The app uses ordinary Auth, Postgres and PostgREST, with no paid features required.
3. Copy `.env.example` to `.env.local` and set the variables below. Restart the Next.js process. Use HTTPS for a hosted app.
4. In Supabase Auth, enable the email provider and confirmation. Set **Site URL** to the app origin. Allow `<origin>/auth/callback` and `<origin>/auth/callback?flow=recovery`. Copy the email templates in `supabase/templates` into the hosted Confirmation and Recovery templates. The token-hash links work when the email opens on a different browser. The bundled Supabase email service is restricted to authorized recipients. Configure an SMTP provider to send production mail to other users. [Supabase email delivery](https://supabase.com/docs/guides/auth/auth-smtp)
5. For optional Google OAuth, enable and configure Google in Supabase Auth, register the Supabase callback URL shown by the provider settings in Google Cloud, then set `BUZZILLION_GOOGLE_AUTH=true`. The app receives the final PKCE callback at `/auth/callback`. [Supabase Google setup](https://supabase.com/docs/guides/auth/social-login/auth-google)

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project API URL. HTTP is supported only on loopback. |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable key or legacy anon key. The app uses it server-side with the player session. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase secret key or legacy service-role key for verified writes and Auth deletion. |
| `BUZZILLION_APP_ORIGIN` | Exact app origin without a trailing slash, such as `http://localhost:3000`. Required for accounts. |
| `BUZZILLION_GOOGLE_AUTH` | Set to `true` to show Google OAuth. |
| `BUZZILLION_TRUSTED_IP_HEADER` | Optional. Supply only a header overwritten by a trusted proxy with a single IP. |

### Statistics, XP and imported history

- Verified Classic results are written once from the server after accepting the final results transition. Accuracy is correct rounds divided by seven per match. Skips and timeouts count as incorrect rounds. A guess retried within a round does not count as an extra round.
- XP uses a configurable completion + difficulty + performance formula. A match needs at least one correct answer to earn XP, advance qualifying-match milestones or count toward a streak. Daily streaks use UTC. The achievement collection displays saved progress, and newly unlocked achievements appear after verified Classic results. Existing accounts receive the two new achievements if their persisted totals qualify. See the [architecture](ARCHITECTURE.md) for progression thresholds and the security model.
- **Import this browser** in Account settings saves its preferences and up to 100 guest matches in a private, unverified archive. Imported matches never enter verified totals or achievements. Saved preferences can be applied to any browser through Account settings. The lobby’s quick settings affect the current browser.
- **Export account data** downloads a JSON file. Account deletion requires a recent sign-in and typed confirmation. It removes the Auth user and associated rows. Browser-local guest history and preferences remain on that device.
- In-flight matches are process-local, so run one Next.js instance for Classic or use sticky routing. After 30 minutes of inactivity, 24 hours total, or a process restart, a match expires. A completed result awaiting a failed database write can be retried from its results screen while the session exists.

### Phase 3 verification

ESLint and TypeScript passed. All 35 Vitest tests passed, including the migration on PostgreSQL through PGlite, RLS and role grants, replay-safe statistics and achievements, and mocked Auth HTTP and session flows. The 128-question validation and production build passed. Nine Playwright cases passed at 1440 × 900 and 412 × 839. The repeated mobile timer check was intentionally skipped. Browser runs used Chromium 158 and covered real guest rounds plus account UI with mocked responses. Browser bundles were checked for private question data and the privileged environment variable. A live Supabase project was unavailable, so hosted Auth, SMTP, OAuth, and PostgREST were not verified end to end.

| Local performance check | Cold | Warm p50 | Warm p95 |
| --- | ---: | ---: | ---: |
| Production guest Classic start | 170.09 ms | 6.46 ms | 14.58 ms |
| Verified match transaction with unlock receipt on PGlite | 23.17 ms | 1.57 ms | 4.24 ms |

Each measurement used 40 sequential warm samples after one cold operation. The PostgreSQL timing is for local PGlite, excluding hosted service network latency.

## Phase 4 · Private multiplayer

Open **Multiplayer** from the lobby. Create a room, send the six-character code or invitation link, and have each connected player mark ready. The host can change settings or remove a player in the lobby. A match starts with 2–12 players. A late joiner can spectate if a seat is available. Reopen the room in the same browser and Auth session to reconnect. The server transfers hosting to the earliest connected player when it observes the host has been absent for 22 seconds.

Rooms support 5, 7, 10, or 15 rounds and 15, 25, 30, or 45 seconds per question. Category and difficulty filters are strict. If a filter cannot supply enough verified distinct questions, broaden it or choose fewer rounds. Rounds open after a countdown and reveal answer distribution and points for eight seconds before moving on. A valid submission locks the answer for that round. A wrong guess can be retried within the deadline and attempt limit.

### Enable private rooms

1. Configure the [Supabase project and application environment](#configure-supabase). Apply migration `supabase/migrations/20261128000300_private_multiplayer.sql` with `supabase db push` before starting the updated app. A fresh local stack applies all three migrations with `supabase db reset`.
2. For guest rooms, enable **Anonymous Sign-Ins** in Supabase Auth. The included local configuration enables this. The app uses a temporary anonymous identity for room membership. Regular account sign-in and Classic guest play remain available. Review your project's anonymous Auth rate limits before enabling broad guest traffic. [Anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous)
3. Enable Realtime Postgres Changes for `public.mp_signals`. The migration adds that table to `supabase_realtime` when the publication is present. Only the room ID and version are replicated. If the socket is unavailable, the room checks the authorized server snapshot every five seconds. [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes)
4. Rooms are inaccessible after expiry. New room traffic lazily deletes expired data. For cleanup with no incoming traffic, enable Supabase Cron and schedule `select public.mp_cleanup();` every five minutes under an administrative database role. If retaining temporary guest Auth accounts is undesirable, periodically remove expired anonymous identities with no active room membership following the Supabase Auth cleanup guidance. The app does not delete normal Auth accounts as part of room cleanup.

### Scoring

Let `w` be the accepted answer's provisional weight, `V` the number of players who submitted a valid answer, `F` the number whose answer normalizes to the same canonical choice, and `N` the starting roster size.

```text
points = 40 + floor(20 × (101 − w) / 100)
            + floor(40 × (V − F) / (max(4, N) − 1))
```

| Example | Points |
| --- | ---: |
| Two players give the same answer, each with weight 50 | 50 each |
| Two players give different valid answers, each with weight 50 | 63 each |
| An eight-player room has seven valid replies, split 5–2. Both choices have weight 50. | 61 for the common choice, 78 for the rare choice |
| Invalid or unanswered | 0 |

Aliases share one count. Unanswered players cannot increase the bonus. Equal scores share a rank. The four-player denominator floor limits the bonus in small rooms.

### Private results and verification

Completed account matches appear under Private multiplayer on the profile and in data export. Multiplayer XP is separate from Classic level, awards and streak totals. To earn multiplayer XP, at least three registered players must each have at least five qualifying Classic matches and at least three correct answers in the room. Each eligible account earns at most 30 XP from one qualifying completed room per UTC day. Guest, unfinished and ineligible results earn zero. Rooms award no rating.

Local verification passed ESLint, TypeScript, 44 unit and integration tests, the 128-question validation, and the production build. Playwright passed 11 desktop and mobile checks, with the duplicate mobile Classic timer case skipped. The multiplayer browser test used three isolated guest contexts through the production Next.js routes backed by PGlite and mocked Supabase transport. Database simulations completed 2-, 4-, 8- and 12-player games and exercised persisted recovery, authorization, deadlines, alias counts, ties and reward replays.

| Local 12-player benchmark | Result |
| --- | ---: |
| Room snapshot RPC, warm p50 / p95 | 1.37 ms / 1.80 ms |
| Active-round snapshot JSON | 2,489 bytes |
| Score and reveal 12 accepted answers, one sample | 3.60 ms |
| First reveal snapshot JSON | 3,627 bytes |

The snapshot measurement used 40 sequential samples against in-process PGlite after warmup. These timings exclude network, hosted Auth and WebSocket propagation. No configured hosted Supabase instance was available, so production Realtime delivery remains unverified.

## Phase 5 · Public play and leaderboards

Open **Find a public match** from the lobby. Casual is practice against other players, with guest access when anonymous sign-ins and the Casual guest setting are enabled. Ranked requires a confirmed registered account, a username, and a current verified question snapshot. Each public room uses seven questions, 25 seconds per question, balanced categories and difficulty, and the same scoring and answer rules as private multiplayer. After accepting an offer, the match lobby opens automatically. Reload its URL in the same session to reconnect.

The target is six players. Operators can change the minimum, target and maximum in `public.queue_rules`. Defaults are 2/6/6 for Casual and 4/6/6 for Ranked. Ranked starts with a ±100 rating band, adds 50 every 15 seconds, and caps the band at ±500. After a minute the queue may form a room at the configured minimum. Searches last up to five minutes and require a heartbeat within 35 seconds. Offers last 20 seconds. Accepted players keep their queue time when an offer expires. A player who declines or misses the deadline can start a new search. Matchmaking displays actual elapsed time. It creates rooms only from accepted real queue entries.

### Ranked beta rating

The rating uses pairwise Elo for free-for-all placement. A 400-point scale gives each pair an expected result. Placement contributes 1 for a win, 0.5 for a tied placement, or 0 for a loss. Each pair trades the same integer amount in opposite directions. The payer cannot go below zero.

```text
E = 1 / (1 + 10^((opponent rating − player rating)/400))
pair transfer = round(K / (starting players − 1) × (pair result − E))
player change = sum of pair transfers
```

New accounts start at 1,000. The default placement period is five rated, finished matches. The K value is 48 for two placement players, 32 for a mixed pair and 24 for an established pair. Defaults are managed in `public.rank_rules`. The [Weng–Lin multiplayer model](https://www.jmlr.org/papers/volume12/weng11a/weng11a.pdf), used as the basis for OpenSkill-style Bayesian updates, would track a richer uncertainty estimate. Pairwise Elo uses fewer stored parameters and makes individual transfers and a stable closed rating pool easy to audit in SQL. [FIDE rating reference](https://handbook.fide.com/chapter/B022024)

| Example | Rating change |
| --- | --- |
| Six new players at 1,000 finish in distinct order | +25, +15, +5, −5, −15, −25 |
| Two provisional 1,000-rated players tie in a six-player room | That pair transfers 0 |
| Provisional 1,000 beats provisional 1,400 in a six-player room | +9 to the lower-rated player; −9 to the higher-rated player |

| Division | Beta rating |
| --- | --- |
| Worker Bee | 0–799 |
| Honey Bee | 800–1,099 |
| Gifted Bee | 1,100–1,399 |
| Legendary Bee | 1,400–1,699 |
| Mythic Bee | 1,700–1,999 |
| Supreme Beekeeper | 2,000+ |

Ranked departures before final results place the departing player below finishers and trigger a ten-minute Ranked cooldown. For a connection drop, settlement treats a player as abandoning if they have had no contact for at least 30 seconds, were last seen before the penultimate round closed, and did not submit a valid answer in either of the last two rounds. A room with no remaining players seen in 45 seconds is voided during maintenance. Rating moves only if at least half the starting roster, with a minimum of two, finish with a valid answer. The same pair can exchange rating in at most two matches per rolling 24 hours. Later pairings are logged for review. Rating concentration and grouped departures also produce review flags. These flags do not ban anyone.

### Leaderboards and privacy

Players opt in through **Account settings → Profile visibility**. The five boards show rating, rated first-place finishes, Classic personal best, lifetime verified Classic score, and verified Classic category accuracy with at least 14 opportunities in the category. Equal values share a rank, with usernames ordering tied rows. Search matches username prefixes, and the rank lookup returns the exact public player's global position. Private profiles are removed from public boards on their next refresh. No imported guest or private-room score is eligible. Each account's private profile includes peak rating, placements, results and a rating trend. Public profiles expose only competitive summary fields. A tied rated first counts as a first-place finish.

### Deploy public play

1. Merge the Phase 3 and 4 dependencies before Phase 5, then run `supabase db push`. The new migration is `supabase/migrations/20261128000400_public_ranked.sql`. A fresh `supabase db reset` applies all four migrations.
2. Use the existing Supabase environment and email verification setup. Confirm that `public.mp_signals` is in `supabase_realtime` for live room updates. Queue and offer changes use authenticated polling every three seconds. The existing room polling fallback remains available.
3. For guests, enable anonymous sign-ins in Supabase Auth and keep `public.queue_rules.guests` true for `casual`. To disable guest Casual, an administrator can run `update public.queue_rules set guests=false where mode='casual';`. Registered players can continue to queue.
4. Request-driven maintenance expires old state. For cleanup during idle periods, optionally schedule `select public.queue_cleanup();` once a minute using Supabase Cron under an administrative database role. Inspect `public.rank_matches.flags` and `public.rank_pairs` when reviewing competitive integrity. No paid service is required for the beta design.
5. Run a hosted smoke test with verified users and separate guest sessions before advertising public play. Check reconnects, Realtime delivery, database latency, and abuse rate limits under the expected load.

Local checks passed ESLint, TypeScript, 55 unit and database tests, 128-question validation, a production build and the secret scan. Chrome Headless Shell 159 passed 17 Playwright checks across desktop and mobile. The duplicate mobile Classic timer check was skipped. Browser tests use PGlite and mocked Supabase Auth and transport. In a loopback PostgreSQL 17.12 run, 18 concurrent players received three six-player rooms. Twelve concurrent settlement requests for one room produced six result rows and fifteen pair records exactly once. Among 8,000 deterministic six-player simulations, the fixed 48-player rating pool stayed at 48,000. The strongest 12 synthetic players finished at an average of 1,254.8 and the weakest 12 averaged 734.3. The strongest group gained 614 total points during placements. The largest individual change was 25 points in that run.

| Local PostgreSQL operation | Warm p50 | Warm p95 |
| --- | ---: | ---: |
| Restore an active queue assignment, 40 samples | 0.29 ms | 0.55 ms |
| Rating page and username lookup over 5,000 synthetic public profiles, 40 samples | 8.49 ms | 9.43 ms |

The 18-player join, offer, acceptance and recovery sequence took 364.66 ms in one local run. These timings exclude internet transport, Auth and Realtime. Hosted Supabase integration and production queue latency remain unverified.

## Phase 6 · Enhanced Mode

Choose **Play Enhanced** from the Classic home page. Solo and public Casual Enhanced use ten 25-second rounds. Private Enhanced hosts can change the round count, timer, categories, difficulty, capacity, and guest access. Equip three distinct abilities before play. The Enhanced page saves a loadout to the signed-in account or the guest browser. In a private lobby, equip a room loadout before marking ready.

| Ability | Energy | Effect |
| --- | ---: | --- |
| Haste | 2 | Extends your deadline by five seconds for the current question. |
| Focus | 3 | Adds 25% of your rarity score if you answer correctly in the current round. |
| Inspire | 2 | Shows you the first letter of one valid answer. |
| Honey Shield | 2 | Awards 20 points when you miss the current round. |
| Honey Mark | 4 | Adds 50% of the rarity score above the 40-point correct-answer floor for the current round. |
| Conversion | 1 | Trades remaining energy for two points per unit after the cost, up to 18 points, once during the final reveal. |

Each match starts at three energy. Correct answers restore one energy and restore one extra when the answer's provisional rarity weight is 15 or lower. Energy is capped at ten and cleared after final settlement. Activate at most one answering-phase ability per round, before locking a correct answer or reaching your deadline. Each of these abilities has a one-round cooldown. Conversion has its own window. The server adds the ability bonus and then the streak bonus to the existing rarity score, rounding each percentage down. Each prior correct answer in the streak adds three points, up to nine. A missed round resets the streak, including when Honey Shield scores.

Enhanced progress includes account match history, best and average scores, longest streak, all six usage counts, verified wins, and ten achievements. Achievements count completed matches with at least half the rounds correct and at least three correct answers. To earn Enhanced XP, an account also needs five eligible Classic matches. Multiplayer rewards and verified wins require at least three qualifying, established accounts. A verified win requires sole first place among finishers. Rewards are capped at 30 XP from one Enhanced match per UTC day. The account export includes Enhanced records. Classic leaderboards and Ranked ratings use their existing game results.

Apply `supabase/migrations/20261128000500_enhanced_mode.sql` with `supabase db push` before deploying the Phase 6 application. Solo Enhanced also needs Supabase. Enable Anonymous Sign-Ins to support guests, and set `queue_rules.guests` for `casual-enhanced` to control its guest queue. Room updates use the existing Realtime channel and polling fallback.

The deterministic balance test runs 500 ten-round Solo trials for each of the 20 loadouts. It shares timing and answer-confidence assumptions across loadouts and uses the database scoring and energy functions. Across 10,000 matches, the mean score was 315.52 against 226.22 without abilities. The highest observed score was 737. Players earned 68,461 energy and spent 86,116, including Conversion. They had 12,345 energy left before reset. Haste, Inspire, and Conversion led at 374.44 points per match, followed by Haste, Inspire, and Honey Shield at 369.60. The simulation favors Haste and Inspire because it models some missed answers as recoverable with five extra seconds or one letter. Honey Mark was used least. These results are a baseline for multiplayer and live balance testing.

| Ability | Simulated activations |
| --- | ---: |
| Haste | 5,921 |
| Focus | 7,842 |
| Inspire | 3,601 |
| Honey Shield | 11,387 |
| Honey Mark | 1,406 |
| Conversion | 3,659 |

On local PostgreSQL 17.12, twelve concurrent retries created one Solo room. Concurrent retries for Focus and Conversion each produced one activation. Twelve concurrent final syncs across two rooms for one account settled two results and awarded one 30 XP daily reward.

## Phase 7 · Seasons, Daily Challenge, and cosmetics

**The First Bloom** is seeded as an unscheduled 60-day season with 50 free reward levels. An authorized administrator chooses its start and end. The Season page shows UTC deadlines, mission progress, earned and upcoming rewards, and recent unlocks. The archive keeps personal XP and Ranked performance plus leaderboard snapshots. Public standings respect profile visibility.

### Seasonal XP and missions

Level = `min(50, floor(season XP / 100))` for The First Bloom. Start at level zero and earn 30 XP for each of the first six qualifying matches per UTC day. Daily and weekly missions grant their configured XP once on completion during an active season. The first track unlocks a cosmetic automatically at every level. Ownership, lifetime XP, achievements, and historical results persist across seasons. Mission edits take effect at the next daily or weekly rotation.

| Rule | Qualification |
| --- | --- |
| Verified completion | Registered player with a profile, a server-settled match, and at least half the rounds correct, rounded up, with a minimum of three. |
| Private and unranked public rooms | At least three qualifying players who each have five eligible Classic matches. Each qualifying opponent group counts once per player per UTC date. Intentional departures and deserted rooms are excluded. |
| Ranked | Completed, rated, unflagged settlement with at least two qualifying players. The underlying Ranked integrity rules still apply. |
| Daily Challenge missions | Each completed official attempt counts for designated Daily Challenge missions. Other counters and match XP still require the minimum correct answers. |
| Rare answers and abilities | A provisional rarity weight of 15 or lower counts as rare. Enhanced ability progress requires a scored effect, a correct answer using Haste's extra time, or a correct answer after Inspire reveals a hint. |

Three daily missions rotate at midnight UTC and five weekly missions rotate on Monday at midnight UTC. The default pools include match counts, correct answers, category mastery, rare answers, streaks, cumulative score, distinct modes, official Daily Challenges, and effective Enhanced ability use. Default daily rewards range from 20 to 30 XP and weekly rewards range from 45 to 65 XP. Missed missions expire with their window. Earned rewards stay in the collection.

### Daily Challenge

Each UTC date has seven questions in a fixed order shared by all official players. The server uses a secret HMAC seed and the validated question bank to create a private deck and pins the result in PostgreSQL. Only the active question is sent. Each question allows one answer within 25 seconds and scores `101 − provisional weight` for a valid answer. At UTC rollover, unfinished attempts expire.

A unique account/date constraint and transactional row locks enforce one official attempt and one score, including across reloads and concurrent requests. The Daily board shows up to 50 public profiles ordered by score and correct count. The account sees its own result, relative rank, and completion streak. Sharing includes the UTC date, score, and correct count. Guests can practice, and signed-in players unlock practice after finishing the official run. Practice draws from a separate pool, carries no reward or leaderboard eligibility, and its transient records expire.

### Collection and administration

The collection offers 50 original geometric cosmetics across seven collections and seven slots. Starter and Classic achievement items also have evergreen unlock paths. Equip items you own from the collection screen, which includes rarity labels, previews, and a clear option for each slot. Themes, frames, titles, and effects are decorative. Reveal art has a static reduced-motion presentation.

For development or deployment:

1. Apply the existing migrations plus `20261128000600_seasons.sql` through `20261128001000_phase7_progression.sql` with `supabase db push` before starting this app revision.
2. Set `DAILY_CHALLENGE_SEED` to a stable server-only random value of at least 32 characters. Provide the existing Supabase settings and validated question snapshot. A pinned deck stays playable after a bank update.
3. From a privileged database connection, insert the verified administrator's existing profile UUID into `public.season_admins(user_id)`. That account can use `/admin/season` to schedule a season, assign track rewards, edit future missions, enable or disable cosmetic presentation, preview XP and validate Daily generation. Administrative changes and reward transactions have separate logs.
4. Keep the Ranked reset at 0% unless explicitly enabling it for a scheduled season. A nonzero percentage moves rating toward 1,000 at activation. It preserves peak and lifetime history. The season view, Ranked queue, or trusted settlement processes due transitions atomically.

### Progression simulation

The deterministic 60-day simulation ran the database XP and mission rules with a mix of qualifying modes, answer counts, categories, rarity, and effective abilities. It included one official Daily Challenge on alternate days. These are modeled activity patterns, with every simulated match qualifying.

| Qualifying matches per day | Level 10 | Level 25 | Level 50 | XP by day 60 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | Day 13 | Day 30 | Day 57 | 5,135 |
| 3 | Day 6 | Day 14 | Day 27 | 11,290 |
| 6 | Day 4 | Day 9 | Day 17 | 17,480 |

### Verification and performance

The native PostgreSQL 17.12 check used separate connections. Twenty-four concurrent starts and sixteen final-answer replays produced one official score. Twenty-four concurrent requests for twelve distinct gameplay events produced twelve receipts and kept base XP at its 180-point daily cap. The test also checked that every completed mission had one XP ledger entry.

| Local RPC, 2,001 synthetic players | Warm p50 | Warm p95 |
| --- | ---: | ---: |
| Daily overview and leaderboard | 11.07 ms | 25.87 ms |
| Season overview and leaderboard | 23.41 ms | 37.95 ms |

Each measurement used 40 loopback samples while other local checks were running. Browser tests use production Next.js routes backed by PostgreSQL through PGlite and mocked Supabase Auth and transport. Hosted Auth, Realtime delivery, and production latency still need verification.

## Update the knowledge database

Run the commands from the project root.

| Command | What it does |
| --- | --- |
| `npm run wiki:import` | Normalize `data/wiki/reviewed-facts.json` into `.wiki-cache/knowledge.v1.json`. |
| `npm run wiki:refresh` | Rebuild the normalized cache offline from the reviewed facts. |
| `npm run wiki:refresh -- --online` | Stage new or changed Fandom revisions for review. Set `BUZZILLION_WIKI_CONTACT` to your contact email. |
| `npm run wiki:generate` | Generate and validate `data/wiki/questions.v1.json`, the server bank. |
| `npm run wiki:validate` | Regenerate in memory and check the existing snapshot against the same reviewed facts and templates. |
| `npm run wiki:stats` | Print entity, source, question and rejection counts, plus generation and validation timings. |
| `npm run wiki:export` | Write a dated, versioned copy of the validated snapshot. Use `-- --out <path>` for a custom location. |

To publish updates, review the affected facts and answer coverage, update their source timestamps and revision IDs when available, and edit `data/wiki/reviewed-facts.json`. Run import, generate, validate and stats. Restart or redeploy the server to load the new bank. Offline commands accept `-- --from <path>` for a different reviewed export. Supply the same input and the same optional UTC `--as-of YYYY-MM-DD` date to reproduce a snapshot. To test for stale evidence before publishing, run stats with the current UTC date. Online refresh uses a 24-hour metadata cache. `--force` rechecks metadata while still only downloading changed revisions.

## Phase 2 completion report

The reviewed corpus imports **327 entities from 32 reference records**. It includes 46 bees, 11 abilities, 46 gifted bonuses, 23 fields, 21 equipment records, 56 items, 11 mobs, 8 NPCs, 50 quests, 26 amulets, 22 stickers and 7 game mechanics. One quest record remains flagged for review.

| Category | Beginner | Intermediate | Advanced | Expert | Endgame | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Bees | 8 | 9 | 16 | 5 | 0 | 38 |
| Fields | 5 | 7 | 2 | 0 | 0 | 14 |
| Equipment | 1 | 2 | 0 | 6 | 2 | 11 |
| Items | 1 | 1 | 0 | 13 | 0 | 15 |
| Mobs and bosses | 1 | 1 | 6 | 15 | 0 | 23 |
| NPCs | 1 | 2 | 0 | 0 | 0 | 3 |
| Quests | 0 | 0 | 5 | 0 | 1 | 6 |
| Amulets | 0 | 5 | 4 | 2 | 1 | 12 |
| Stickers | 0 | 0 | 3 | 0 | 0 | 3 |
| Game mechanics | 0 | 2 | 0 | 1 | 0 | 3 |
| **Total** | 17 | 29 | 36 | 42 | 4 | 128 |

**219 candidates produced 128 validated questions.** Of the 91 rejected candidates, 77 had fewer than two accepted answers and 14 duplicated a prompt or answer set. For example, the Common rarity has one bee, and the eight-hour Memory Match question matched the same answers as the high-cost variant. The snapshot records each rejection. Validation also rejects unreviewed, outdated, ambiguous, and incompletely sourced candidates.

The evidence supports 128 distinct questions under these rules. The remaining work toward 500 is expanding reviewed answer sets, especially in NPCs, quests, stickers and mechanics. The corpus covers the 46-bee roster, selected ability lists, the 17 mountain fields, selected recipes and the six regular field mobs. Coverage is selective for bosses, quests, stickers, items and equipment. Disputed reward quantities and incomplete ability or drop lists were excluded from questions that require those facts.

### Wiki access and attribution

The importer uses the versioned response format of the MediaWiki Action API. Fandom’s robots file lists distinct rules for named crawlers and API paths. The importer checks the rules for its own identity before making API requests. The CLI stages revision changes for manual review. The packaged bank uses reviewed factual extracts from the Bee Swarm Simulator Wiki and named community references. Direct live Fandom retrieval was unavailable in this environment. Mocked responses exercise revision parsing, throttling, caching and access failure. [Revisions API](https://www.mediawiki.org/wiki/API:Revisions) · [API etiquette](https://www.mediawiki.org/wiki/API:Etiquette) · [Wiki robots.txt](https://bee-swarm-simulator.fandom.com/robots.txt)

Bee Swarm Simulator is created by Onett. Fandom wiki text generally carries CC BY-SA 3.0, with exceptions for third-party material. Buzzillion ships factual data and original prompts and artwork. It distributes no scraped article HTML, wiki prose, game art or game audio. Each entity links to its publisher and reference, and round reveals link to a supporting reference. [Fandom licensing](https://www.fandom.com/licensing) · [Bee Swarm Simulator Wiki](https://bee-swarm-simulator.fandom.com/wiki/Bee_Swarm_Simulator_Wiki)

### Verification

```sh
npm run wiki:validate
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright starts the production build. If using an existing Chromium binary, set `BUZZILLION_CHROMIUM_PATH` to its absolute path.

ESLint, TypeScript, the 21 Vitest tests, deterministic snapshot validation, and the production build passed. Playwright passed three checks on the production server, including full desktop (1440 × 900) and mobile (412 × 839) Classic runs and the real 25-second deadline. The duplicate mobile timer check was intentionally skipped. The browser runs used Chromium 158. The exported snapshot matched the published bank byte for byte.

### Performance

| Measurement | Result |
| --- | ---: |
| Offline generation | 63 ms |
| Deterministic revalidation | 36 ms |
| Serialized snapshot, compact JSON | 196,439 bytes |
| First production match start, including bank load | 152 ms |
| Warm production match start, p50 / p95 | 5.6 ms / 12.3 ms |

Measurements are a local Node.js 24 run. Warm latency is based on 40 sequential loopback requests. A separate production run with the snapshot omitted opened a match from the original seed bank.

## Runtime limits

Configured deployments persist active matches and verified progression in PostgreSQL. The offline guest fallback stores preferences and history in the browser and keeps active Classic sessions in a bounded server process. An offline session expires after a process restart or 30 minutes of inactivity. See [ARCHITECTURE.md](ARCHITECTURE.md) and [ROADMAP.md](ROADMAP.md).

## Phase 8 · Private beta readiness

Phase 8 prepares a manually deployed, invitation-only Vercel preview backed by a separate Supabase project. A hosted deployment requires owner-provisioned staging access. The first season remains unscheduled.

- [Deployment and environment settings](DEPLOYMENT.md)
- [Readiness and security audit](PRODUCTION_CHECKLIST.md)
- [Private beta and hosted test plan](BETA_TESTING.md)
- [Incident response and recovery](INCIDENT_RESPONSE.md)
- [Policy and attribution review](docs/legal-review.md)

## Phase 9 · Content and launch polish

Start a guest Classic game from the homepage when access is allowed. The optional [play tutorial](app/help/page.tsx) covers Classic, rarity, Enhanced abilities, multiplayer, Ranked, and Daily and season rewards.

Verified play can earn 50 achievements and 75 cosmetics. The original First Bloom rewards remain in an unscheduled season with 50 levels. The private deployment defaults block crawler indexing.

The competitive question engine filters published revisions and reduces recent repeats. Empirical rarity falls back to provisional weights when verified Ranked evidence is insufficient. Match starts freeze the applicable scores. See [empirical rarity](docs/empirical-rarity.md) and [the Enhanced balance simulation](docs/enhanced-balance.md).

See the [question bank audit](docs/question-expansion.md) for release counts, source coverage, candidate rejections, and the review workflow.
