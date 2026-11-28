# Buzzillion

Buzzillion is an unofficial Bee Swarm Simulator trivia game. In Classic, answer seven questions with 25 seconds per round, retry guesses before the timer expires, and earn points from provisional rarity weights.

![Buzzillion Classic lobby in dark and gold](docs/images/classic-desktop.webp)

[Mobile screenshot](docs/images/classic-mobile.webp) · [Architecture](ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## Features

- **Classic trivia.** Submit an answer or alias, see scoring breakdowns, and filter by category or difficulty.
- **Offline question bank.** Play from 128 reviewed questions across ten categories and five difficulty levels. Classic also ships a fallback seed bank.
- **Guest and account play.** Keep guest progress in your browser. Optional Supabase accounts add verified match history, private-by-default profiles, XP, streaks, and 17 achievements.
- **Private multiplayer.** Invite up to 12 players to synchronized Classic-style rooms with live standings and separate account statistics.
- **Wiki tooling.** Import reviewed facts offline, refresh wiki revisions through the CLI, and generate versioned snapshots with provenance and rejection reports.

**Stack** · Next.js and React, TypeScript, Tailwind CSS, Framer Motion, Lucide, Zod, Supabase Auth and PostgreSQL, Vitest, Playwright.

Buzzillion is a fan project unaffiliated with Onett or Roblox. Bee Swarm Simulator is created by Onett. Trivia facts include per-question references to the Bee Swarm Simulator Wiki and other named community references. The project ships original interface copy and artwork. [Source access and attribution](#wiki-access-and-attribution)

## Run locally

Use Node.js 22.12 or later and npm.

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Use `npm run build` and `npm run start` for production. The package includes the generated offline bank and the original 12-question fallback. Guest setup and gameplay require no wiki connection, paid service, AI model, or credentials.

The **Filters** control next to Play Classic lets you prefer a category and difficulty. Classic uses exact matches first, then favors the selected category, then the selected difficulty, then fills from the rest of the bank. Within each tier it favors categories and difficulty levels seen less often in the current match. If a filtered pool has seven or more questions, all seven come from that pool. A question appears at most once per match.

Rarity weights for generated questions come from a stable ordering of answer IDs. They are provisional placeholders without player guess data. Old scores remain in local history.

## Phase 3 · Accounts and progression

An optional Supabase project adds email/password accounts, a private player profile with statistics, paginated history, 17 achievements, and account export and deletion. Confirm your email and choose a username before starting a match you want saved. You can opt into a public link at `/players/<username>`. Public links show the username, geometric avatar and account join date. Account statistics, achievements, preferences and history remain private.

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

Buzzillion uses one process for active matches and stores progression on the current browser. A match cannot resume after refresh. Restarting the server or leaving a session idle for 30 minutes expires it. See [ARCHITECTURE.md](ARCHITECTURE.md) and [ROADMAP.md](ROADMAP.md).
