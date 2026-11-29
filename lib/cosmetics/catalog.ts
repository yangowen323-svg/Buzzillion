import { achievementForCosmetic, expandedAchievementNames } from '../achievements/expansion';

export const cosmeticSlots = ['avatar', 'frame', 'banner', 'title', 'theme', 'reveal', 'rank'] as const;
export type CosmeticSlot = typeof cosmeticSlots[number];
export const slotLabels: Record<CosmeticSlot, string> = {
  avatar: 'Avatar', frame: 'Avatar frame', banner: 'Profile banner', title: 'Profile title',
  theme: 'Game theme', reveal: 'Reveal effect', rank: 'Rank trim',
};
const firstBloomCollections = ['first-bloom', 'golden-hive', 'crimson-swarm', 'diamond-hive',
  'gummy-glow', 'neon-pollen', 'royal-keeper'] as const;
const expansionCollections = ['stillwater', 'trail-map', 'twilight-observatory'] as const;
export const cosmeticCollections = [...firstBloomCollections, ...expansionCollections] as const;
export type CosmeticCollection = typeof cosmeticCollections[number];
export type CosmeticRarity = 'Common' | 'Rare' | 'Epic' | 'Legendary';

type Collection = {
  name: string;
  rarity: CosmeticRarity;
  color: string;
  shade: string;
  items: readonly string[];
};
export const collectionDetails: Record<CosmeticCollection, Collection> = {
  'first-bloom': {
    name: 'First Bloom', rarity: 'Common', color: '#c8e993', shade: '#263720',
    items: ['Clover Scout', 'Petal Rim', 'Meadow Crossing', 'First Forager', 'Clover Dusk', 'Seedburst', 'Sprout Trim'],
  },
  'golden-hive': {
    name: 'Golden Hive', rarity: 'Rare', color: '#f4cc68', shade: '#382815',
    items: ['Amber Guard', 'Honey Filigree', 'Hive at Sundown', 'Combkeeper', 'Amber Lantern', 'Honeyfall', 'Gilt Trim'],
  },
  'crimson-swarm': {
    name: 'Crimson Swarm', rarity: 'Epic', color: '#ffa08f', shade: '#381c21',
    items: ['Cinder Striker', 'Ember Ring', 'Crimson Crossing', 'Cinder Herald', 'Banked Fire', 'Ember Scatter', 'Flare Trim'],
  },
  'diamond-hive': {
    name: 'Diamond Hive', rarity: 'Legendary', color: '#acf2fc', shade: '#122f3b',
    items: ['Prism Wing', 'Facet Halo', 'Crystal Gallery', 'Prism Keeper', 'Glacial Vault', 'Shard Bloom', 'Facet Trim'],
  },
  'gummy-glow': {
    name: 'Gummy Glow', rarity: 'Rare', color: '#ffb5df', shade: '#3b2037',
    items: ['Berry Buzzer', 'Sugar Rim', 'Jellybean Fields', 'Glow Collector', 'Berry Pop', 'Gummy Drops', 'Candy Trim'],
  },
  'neon-pollen': {
    name: 'Neon Pollen', rarity: 'Epic', color: '#b4aaff', shade: '#282047',
    items: ['Violet Signal', 'Ion Ring', 'Night Pollinators', 'Voltage Forager', 'Afterglow Circuit', 'Static Burst', 'Pulse Trim'],
  },
  'royal-keeper': {
    name: 'Royal Keeper', rarity: 'Legendary', color: '#f1c5fa', shade: '#342344',
    items: ['Orchid Regent', 'Court Halo', 'Keeper’s Court', 'Keeper of the Crown', 'Orchid Velvet', 'Regal Flourish', 'Regent Trim'],
  },
  stillwater: {
    name: 'Stillwater', rarity: 'Rare', color: '#87e4d4', shade: '#16373a',
    items: ['Reed Glider', 'Quiet Current', 'Estuary at Dawn', 'Basin Keeper', 'Tideglass', 'Ripplefall', 'Tidal Crest'],
  },
  'trail-map': {
    name: 'Trail Map', rarity: 'Rare', color: '#ecca98', shade: '#3b3025',
    items: ['Ridge Scout', 'Contour Ring', 'Switchback Atlas', 'Trailfinder', 'Highland Survey', 'Waypoint Signal', 'Trailblazer Trim'],
  },
  'twilight-observatory': {
    name: 'Twilight Observatory', rarity: 'Epic', color: '#becbff', shade: '#262547',
    items: ['Orbit Watcher', 'Lunar Aperture', 'Evening Meridian', 'Night Cartographer', 'Blue Hour', 'Orbital Flash', 'Astral Trim'],
  },
};

export type Cosmetic = {
  id: string;
  name: string;
  collection: CosmeticCollection;
  slot: CosmeticSlot;
  rarity: CosmeticRarity;
  unlock: string;
  enabled: boolean;
};
export type EquippedCosmetics = Partial<Record<CosmeticSlot, string>>;
export type CosmeticPresentation = { equipped: EquippedCosmetics; reducedMotion: boolean };
export const defaultCosmeticPresentation: CosmeticPresentation = { equipped: {}, reducedMotion: false };
export type CosmeticOwnership = { cosmeticId: string; source: string; acquiredAt: string };
export type CosmeticsView = CosmeticPresentation & {
  state: 'offline' | 'guest' | 'onboarding' | 'player';
  catalog: Cosmetic[];
  savedEquipment: EquippedCosmetics;
  ownership: CosmeticOwnership[];
};

const seasonal = 'Earn through The First Bloom reward track.';
const alternateUnlocks: Record<string, string> = {
  'first-bloom-avatar': 'Create a player profile or earn through The First Bloom reward track.',
  'first-bloom-frame': 'Finish a verified Classic match or earn through The First Bloom reward track.',
  'golden-hive-banner': 'Earn Perfect Hive in Classic or unlock through The First Bloom reward track.',
};

function collectionCosmetics(collection: CosmeticCollection): Cosmetic[] {
  const { items, rarity } = collectionDetails[collection];
  return cosmeticSlots.map((slot, index) => {
    const id = `${collection}-${slot}`;
    const achievement = achievementForCosmetic.get(id);
    return { id, slot, collection, rarity, name: items[index],
      unlock: achievement ? `Earn the ${achievement} achievement.` : (alternateUnlocks[id] ?? seasonal), enabled: true };
  });
}

export const firstBloomCatalog: Cosmetic[] = [
  ...firstBloomCollections.flatMap(collectionCosmetics),
  { id: 'first-bloom-crown', name: 'Bloom Sovereign', collection: 'first-bloom', slot: 'title',
    rarity: 'Legendary', unlock: seasonal, enabled: true },
];

const expansionHighlights: readonly Pick<Cosmetic, 'id' | 'name' | 'slot' | 'collection'>[] = [
  { id: 'stillwater-splash', name: 'Cattail Splash', collection: 'stillwater', slot: 'reveal' },
  { id: 'trail-map-compass', name: 'Compass Wing', collection: 'trail-map', slot: 'avatar' },
  { id: 'twilight-observatory-transit', name: 'Transit of Light', collection: 'twilight-observatory', slot: 'banner' },
  { id: 'twilight-observatory-zenith', name: 'Keeper of the Zenith', collection: 'twilight-observatory', slot: 'title' },
];

export const cosmeticCatalog: Cosmetic[] = [
  ...firstBloomCatalog,
  ...expansionCollections.flatMap(collectionCosmetics),
  ...expansionHighlights.map(item => ({ ...item, rarity: 'Legendary' as const, enabled: true,
    unlock: `Earn the ${achievementForCosmetic.get(item.id)} achievement.`,
  })),
];

const byId = new Map(cosmeticCatalog.map(item => [item.id, item]));
export function cosmeticById(id?: string, slot?: CosmeticSlot): Cosmetic | undefined {
  if (!id) return undefined;
  const item = byId.get(id);
  return item && (!slot || item.slot === slot) ? item : undefined;
}

export function cosmeticSource(source: string): string {
  if (source === 'profile') return 'Profile created';
  if (source === 'achievement:first-flight') return 'First Flight achievement';
  if (source === 'achievement:perfect-hive') return 'Perfect Hive achievement';
  const achievement = source.startsWith('achievement:') && expandedAchievementNames.get(source.slice('achievement:'.length));
  if (achievement) return `${achievement} achievement`;
  if (source.startsWith('season')) return 'Season reward';
  if (source.startsWith('mission')) return 'Mission reward';
  if (source.startsWith('daily')) return 'Daily Challenge reward';
  return 'Game reward';
}
