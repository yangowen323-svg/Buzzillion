# Enhanced ability balance

Phase 6's 10,000-game synthetic benchmark remains in the regression suite. It yields a mean of 226.22 without abilities, 315.52 with abilities, a maximum of 737, and a winning loadout of Haste, Inspire, and Conversion at 374.44.

Phase 9 adds 14,400 synthetic games. Each of the 20 loadouts plays 48 matched trials under three strategies and five scenario assumptions. Difficulty, knowledge, deadlines, hint effectiveness, and how often other players submit the same answer vary across scenarios. The model calls the production PostgreSQL scoring and energy functions. Multiplayer frequency is synthetic and external to each modeled player's loadout. Ability usefulness, opponent behavior, and permanent balance changes need hosted beta evidence.

| Scenario | Baseline | Balanced policy leader | Mean | Phase 6 leader mean |
| --- | ---: | --- | ---: | ---: |
| Novice | 70.27 | Haste, Focus, Conversion | 114.83 | 111.48 |
| Regular | 193.17 | Haste, Inspire, Honey Shield | 289.21 | 289.00 |
| Expert | 333.71 | Haste, Inspire, Honey Shield | 471.35 | 468.21 |
| Quick expert | 418.31 | Haste, Focus, Inspire | 501.92 | 481.77 |
| Six-player | 234.63 | Haste, Inspire, Conversion | 346.25 | 346.25 |

Haste appeared in each winning loadout. The Phase 6 combination led four of 15 scenario and strategy pairs. The defensive policy led with Haste, Inspire, and Conversion in the regular scenario and Haste, Focus, and Inspire in both expert scenarios. The largest observed score was 713. Total simulated energy was conserved.

| Ability | Activations | Direct modeled points per energy spent |
| --- | ---: | ---: |
| Haste | 5,173 | 26.57 |
| Focus | 9,840 | 4.62 |
| Inspire | 8,008 | 10.47 |
| Honey Shield | 14,734 | 9.39 |
| Honey Mark | 4,797 | 2.06 |
| Conversion | 4,923 | 1.51 |

Direct contribution compares the activation round with the same round without that ability at the same prior streak. The conversion measure includes all energy consumed by conversion. Later streak effects can change total game scores. Haste's modeled lead depends on how often players miss the original deadline but can answer within its extension. Live values remain configurable through `enh_rules` and `enh_abilities`, and rooms freeze the selected balance at start. Phase 9 retains all live values while beta evidence is pending.

Run `npx vitest run tests/enhanced-db6.test.ts --reporter=verbose --disableConsoleIntercept` to reproduce the simulations locally.
