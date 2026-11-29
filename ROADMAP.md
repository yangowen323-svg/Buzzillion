# Buzzillion roadmap

## Phase 1 · Classic foundation

- Responsive lobby with Classic, instructions, settings, stats, and previews of other modes.
- Server-timed Classic matches, answer aliases, retries, scoring, results and local progression.

## Phase 2 · Wiki knowledge and generation

- Versioned knowledge and question snapshots, with an offline import and generation workflow.
- Structured MediaWiki revision refresh with a cache, access controls and a manual review queue.
- Deterministic template generation, provenance checks, duplicate detection, and 128 validated questions across all ten categories.
- Classic category and difficulty preferences, diverse selection and automatic seed fallback.

## Phase 3 · Accounts and progression

- Optional Supabase Auth and PostgreSQL with versioned migrations, private-by-default profiles, and guest mode.
- Verified Classic history, lifetime stats, category mastery, UTC streaks, configurable XP, and 17 achievements with saved progress and unlock notices.
- Private guest-history import, account preferences, export and deletion.
- Mocked Auth coverage, executable RLS and transaction tests on PostgreSQL via PGlite, and responsive browser smoke tests.

## Phase 4 · Private multiplayer

- Invite-only 2–12 player rooms with guest or account membership, ready states, host settings and reconnect.
- PostgreSQL-owned round transitions and scoring, with RLS-protected Realtime invalidations and polling recovery.
- Private multiplayer result history and conservative daily XP rewards in distinct account statistics.

## Phase 5 · Public matchmaking and ranked beta

- Persistent Casual and Ranked queues with skill bands, match offers, automatic room assignment and recovery.
- Seven-round public games on the private-room engine, with atomic pairwise Elo, placements, division emblems and opponent integrity logs.
- Privacy-aware global boards and account-owned competitive history, rating trend and category mastery.
- Maintain beta thresholds while measuring actual queue traffic, rating distribution and hosted delivery.

## Phase 6 · Enhanced Mode

- Ten-round Solo and Casual Enhanced, configurable private Enhanced rooms, and locked three-ability loadouts.
- Server-owned energy, deadlines, cooldowns, streaks, ability effects, and final conversion.
- Enhanced account history, achievements, bounded daily XP, and deterministic balance simulations.

## Phase 7 · Seasonal progression and daily play

- Scheduled seasons with a free reward track, archived standings, and opt-in Ranked transitions.
- Seven-round Daily Challenge with one official account attempt, guest practice, spoiler-free share results, and a UTC leaderboard.
- Configurable daily and weekly missions, 50 original cosmetic unlocks, and nine verified achievements.
- Restricted administration for schedules, rewards, missions, cosmetic availability, and audit history.

## Phase 8 · Infrastructure and private beta readiness

- Protect hosted staging with beta invitations and separate player authentication.
- Verify migration upgrades, distributed request handling, production build boundaries, and recovery procedures.
- Provision staging, verify real email and Realtime, and measure hosted capacity before opening invitations.

## Phase 9 · Content and launch polish

- Expand the question bank from attributed evidence and review revisions before publication.
- Improve variety and versioning for competitive decks. Retain provisional rarity until scored Ranked evidence qualifies for an audited snapshot.
- Expand earned rewards, add optional onboarding, and keep private beta surfaces out of search.
- Reassess Enhanced ability usage during authorized hosted beta. Use the reproducible local models as a baseline.

## Later work

| Feature | Proposed scope |
| --- | --- |
| Knowledge expansion | Review more complete groups of quests, stickers, crafting recipes, drop tables, and ability relationships. Expand toward 500 questions where the evidence supports distinct prompts and complete answer sets. |
| Operational hardening | Verify a deployed Supabase instance, exercise retries under multi-instance load, and add durable in-flight state where needed. |
| Rarity calibration | Version the scoring model and evaluate measured guess frequency once enough eligible observations exist. |
