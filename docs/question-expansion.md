# Phase 9 question bank

The approved November 29, 2026 release has **500 questions**, including all 128 legacy revisions and 372 new ones. Each question asks for one answer from a bounded set of at least two encyclopedia entries. The expansion records its 195 new entities and 83 fact tables in [expansion-facts.json](../data/wiki/expansion-facts.json). Each released question has source evidence attached to every accepted answer and a fixed question revision.

| Category | Questions | Difficulty | Questions |
| --- | ---: | --- | ---: |
| Amulets | 14 | Beginner | 22 |
| Bees | 100 | Intermediate | 85 |
| Equipment | 141 | Advanced | 207 |
| Fields | 51 | Expert | 142 |
| Game mechanics | 20 | Endgame | 44 |
| Items | 52 | | |
| Mobs and bosses | 28 | | |
| NPCs | 6 | | |
| Quests | 83 | | |
| Stickers | 5 | | |

The audit discarded 204 new candidates. Of those, 147 had fewer than two valid choices, 29 duplicated a question or an existing answer set, and 28 referenced an unverified or absent scope. Specific mechanics that can change with a patch, including gear ingredients and exact base statistics, account for 226 questions. Another 14 are explicitly historical or date-scoped. The stable subset qualifies 173 questions for Ranked and 232 for Daily Challenges under the release policy.

## Factual sources

- Onett’s official Roblox description confirms the overall loop of raising bees, gathering pollen, completing bear quests, and battling mobs. It lacks the detail needed to establish closed answers for individual questions. [Official game description](https://www.roblox.com/games/1537690962/Bee-Swarm-Simulator)
- BSSMeta’s structured data and guides give named quest objectives, field gates, badge bonuses, mob loot, shop recipes, planter and nectar relationships, sticker mechanics, and examples of hive compositions. Hive examples are explicitly tied to the dated guide because they are recommendations. [Field guide](https://bssmeta.org/guides/fields) · [Gear guide](https://bssmeta.org/guides/gear) · [Quest guide](https://bssmeta.org/guides/quests) · [Planters and nectar](https://bssmeta.org/guides/planters) · [Activity guide](https://bssmeta.org/guides/activities) · [Hive guide](https://bssmeta.org/guides/hive-meta)
- Bloxodes provides a structured bee roster, equipment cards, and explicit beequip requirements. Questions about unpublished or conflicting attributes were limited to a confirmed scope or dropped. [Bee roster](https://bloxodes.com/wiki/bee-swarm-simulator/bees) · [Equipment](https://bloxodes.com/wiki/bee-swarm-simulator/equipment) · [Beequips](https://bloxodes.com/wiki/bee-swarm-simulator/beequips)
- The community wiki’s historical Bee Bear quest table establishes the 2025 Beesmas scope. The pre-adjustment objectives for the fourteenth quest, which were not corroborated for the later event version, are omitted. [Bee Bear’s 2025 Beesmas quests](https://beeswarmsimulatorwiki.com/wiki/bee-bear/2025/)

The Fandom MediaWiki integration remains available for explicitly configured refreshes. Direct page retrieval for some wiki entries returned restricted-access errors during source collection. This release uses the existing reviewed references and permitted results available from the sources above. The bank stores factual names and values with original question wording. It uses no source artwork, descriptions, or quest dialogue.

## Checks and release process

The deterministic generator selects accepted answers from checked-in fact tables. It rejects missing or unverified scopes, answer sets that collapse to fewer than two choices, overlapping normalized aliases, stale references, and exact or near-equivalent prompts and answer sets. It preserves answer identities when aliases expand. Every approved question records its answer count, answer-set breadth, alias coverage, source classification, version sensitivity, and competitive eligibility. Difficulty is a curator-assigned band based on the level of game knowledge the prompt requires. The bands and provisional rarity scores will need calibration from real player data.

```sh
npm run wiki:generate -- --expansion --out .wiki-cache/questions.candidate.json
npm run wiki:stats -- --expansion
npm run wiki:validate -- --expansion
```

Publish a new snapshot only after reviewing the staged diff, the sources, the rejected candidates, and the question revisions. New templates start at version 1. Increment a template’s version when its published question changes. Legacy v1 snapshots remain immutable. Corrections to legacy questions use an explicitly reviewed replacement revision or lifecycle deprecation. Existing matches retain the question revision they started with.

The runtime checks the version-controlled [release manifest](../data/wiki/release.v2.json) before loading the expanded bank. Generation writes candidates and never changes the release manifest. The approval binds the canonical JSON snapshot by SHA-256, so unapproved edits and unreviewed discovery cannot enter the live pool. Administrative question review has its own validation and approval workflow.
