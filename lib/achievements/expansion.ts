/** Unlock names for the cosmetic collection. The database determines when each milestone is earned. */
export const achievementRewards = [
  ['p9-rare-flight', 'Rare Flight', ['twilight-observatory-reveal', 'twilight-observatory-title']],
  ['p9-field-notes', 'Field Notes', ['trail-map-avatar', 'trail-map-title']],
  ['p9-knowledge-surveyor', 'Knowledge Surveyor', ['trail-map-frame', 'trail-map-banner']],
  ['p9-daily-rhythm', 'Daily Rhythm', ['stillwater-frame', 'stillwater-theme']],
  ['p9-daily-deep-cut', 'Daily Deep Cut', ['stillwater-reveal', 'stillwater-splash']],
  ['p9-rated-debut', 'Rated Debut', ['twilight-observatory-avatar', 'twilight-observatory-frame']],
  ['p9-ranked-breakthrough', 'Ranked Breakthrough', ['twilight-observatory-rank', 'twilight-observatory-zenith']],
  ['p9-tactical-flight', 'Tactical Flight', ['twilight-observatory-theme', 'twilight-observatory-transit']],
  ['p9-circuit-pilot', 'Circuit Pilot', ['stillwater-avatar', 'stillwater-banner']],
  ['p9-four-ways', 'Four Ways to Fly', ['trail-map-theme', 'trail-map-compass']],
  ['p9-mission-mosaic', 'Mission Mosaic', ['trail-map-reveal', 'trail-map-rank']],
  ['p9-four-weeks', 'Steady Flight', ['stillwater-title']],
  ['p9-across-the-board', 'Across the Board', ['twilight-observatory-banner']],
  ['p9-clean-sweep', 'Clean Sweep', ['stillwater-rank']],
] as const;

export const expandedAchievementNames = new Map<string, string>(achievementRewards.map(([id, name]) => [id, name]));
export const achievementForCosmetic = new Map<string, string>(
  achievementRewards.flatMap(([, name, cosmetics]) => cosmetics.map(id => [id, name] as const)),
);
