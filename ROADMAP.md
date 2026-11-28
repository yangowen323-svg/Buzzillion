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

## Later work

| Feature | Proposed scope |
| --- | --- |
| Knowledge expansion | Review more complete groups of quests, stickers, crafting recipes, drop tables, and ability relationships. Expand toward 500 questions where the evidence supports distinct prompts and complete answer sets. |
| Enhanced and Daily Challenge | Add longer or rotating question sets with their own explicit rules. |
| Multiplayer | Add rooms, reconnect handling and shared authoritative session storage. |
| Operational hardening | Verify a deployed Supabase instance, exercise retries under multi-instance load, and add durable in-flight state where needed. |
| Rarity calibration | Version the scoring model and evaluate measured guess frequency once enough eligible observations exist. |
