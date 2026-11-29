# Empirical answer rarity

Buzzillion starts with the reviewed question bank's provisional weights. Snapshot 0 represents provisional scoring. The database accepts empirical observations from completed, clean Ranked matches with rating-eligible participants. Accounts must have a confirmed Auth identity and be at least seven days old. Each observation comes from a correct answer accepted by the game server before the round closed.

Ranked participation and integrity checks exclude unrated, repeated-opponent and flagged rooms. A room with a departed, removed or abandoned player also contributes no observations. Other game modes, guests, wrong answers and unfinished matches contribute none. An authorized operator can exclude a completed room while investigating its integrity. The calculation waits 48 hours from completion and considers a rolling 90-day window. It uses the earliest eligible submission per account, question revision and canonical answer set. A question needs at least 100 distinct accounts, 20 distinct matches and seven distinct UTC dates after deduplication. These checks limit the effect of repeat play, coordinated sessions and short bursts.

## Weight calculation

Each accepted alias resolves to one canonical answer key using the game's answer normalization. A snapshot binds the question ID, version and an order-independent signature of its canonical answer keys. Changes to the answer roster or question version start a fresh sample.

For a qualifying sample, let `N` be its account count, `c` the answer count, `k` the number of accepted canonical answers, and `w₀` the provisional weight. The symmetric prior adds 20 pseudo-observations evenly across the answer roster.

```text
smoothed frequency = (c + 20/k) / (N + 20)
empirical target   = 100 × smoothed frequency
blend              = min(1, (N − 99) / 201)
bounded change     = clamp(empirical target − w₀, −20, +20)
effective weight   = clamp(round(w₀ + blend × bounded change), 1, 100)
```

Blending begins at the sample threshold and reaches its full effect at 300 accounts. Individual weights can move at most 20 points. A question without a qualifying sample uses its provisional weights. Classic and Daily award `101 − effective weight` for a correct answer. Multiplayer also uses the number of accepted answers, the in-room frequency of the selected answer and the roster size through its existing `mp_points` formula. Enhanced applies its own frozen balance configuration to the resulting score.

## Publication and replay

Hosted Classic sessions, multiplayer cards and Daily practice freeze weights at start. An official Daily deck freezes when installed so new entrants receive the same scoring for that UTC day. Local Classic uses provisional weights. Game responses project only current prompts and permitted results. Question lookups, answer keys, unrevealed cards, observations and snapshots are database-private.

After reviewing Ranked integrity flags, a trusted service operator can call `rarity_exclude_room(room_id, reason)` with `integrity_review`, `suspected_automation` or `coordinated_answers`, then run `rarity_publish_snapshot()`. Schedule regular publication and inspection within the trusted environment during beta. Publication removes raw observations older than 90 days and atomically creates a new version, including an empty version if evidence has fallen below the thresholds. Earlier snapshots and started games keep their original scoring inputs. The migration installs no player observations.

The database keeps the exact effective weights and scored inputs on the match's private cards. For saved account Classic matches and finished account multiplayer matches, service-side replay records keep the selected answer, applicable question and snapshot versions, weight, and round calculations after gameplay records expire. Daily keeps the day deck and official earned points. Guest sessions and practice retain their existing expiry. Account deletion cascades to linked observations and replay records. Previously published aggregate snapshots remain available for historical scoring.
