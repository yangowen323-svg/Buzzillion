export const cosmeticSlots = ['avatar', 'frame', 'banner', 'title', 'theme', 'reveal', 'rank'] as const;
export type CosmeticSlot = typeof cosmeticSlots[number];
export const slotLabels: Record<CosmeticSlot, string> = {
  avatar: 'Avatar', frame: 'Avatar frame', banner: 'Profile banner', title: 'Profile title',
  theme: 'Game theme', reveal: 'Reveal effect', rank: 'Rank trim',
};
export const cosmeticCollections = ['first-bloom', 'golden-hive', 'crimson-swarm', 'diamond-hive',
  'gummy-glow', 'neon-pollen', 'royal-keeper'] as const;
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

export const cosmeticCatalog: Cosmetic[] = [
  ...cosmeticCollections.flatMap(collection => cosmeticSlots.map((slot, index) => {
    const { items, rarity } = collectionDetails[collection];
    const id = `${collection}-${slot}`;
    return { id, slot, collection, rarity, name: items[index], unlock: alternateUnlocks[id] ?? seasonal, enabled: true };
  })),
  { id: 'first-bloom-crown', name: 'Bloom Sovereign', collection: 'first-bloom', slot: 'title',
    rarity: 'Legendary', unlock: seasonal, enabled: true },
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
  if (source.startsWith('season')) return 'Season reward';
  if (source.startsWith('mission')) return 'Mission reward';
  if (source.startsWith('daily')) return 'Daily Challenge reward';
  return 'Game reward';
}
