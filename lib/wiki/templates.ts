import { flowerColors, beeColors, beeRarities, type Entity, type EntityOf, type Knowledge } from './knowledge';
import type { Question } from '../game/schema';

export type Candidate = {
  id: string; prompt: string; category: Question['category']; difficulty: Question['difficulty'];
  coverage: string; scope: Entity[]; answers: Entity[]; anchors: Entity[];
};

const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const distinct = <T>(values: T[]) => [...new Set(values)];
const names = (value: number) => value.toLocaleString('en-US');

export function buildCandidates(knowledge: Knowledge): Candidate[] {
  const candidates: Candidate[] = [];
  const entities = <K extends Entity['kind']>(kind: K) => knowledge.entities.filter((entity): entity is EntityOf<K> => entity.kind === kind);
  const lookup = new Map(knowledge.entities.map(entity => [entity.id, entity]));

  function add<T extends Entity>(
    id: string, prompt: string, category: Question['category'], difficulty: Question['difficulty'],
    coverage: string, scope: T[], predicate: (entity: T) => boolean, anchors: Entity[] = [],
  ) {
    candidates.push({ id, prompt, category, difficulty, coverage, scope, answers: scope.filter(predicate), anchors });
  }

  const bees = entities('bee');
  for (const rarity of beeRarities) {
    add(`bee-rarity-${slug(rarity)}`, `Name a ${rarity} bee.`, 'Bees', 'Beginner', 'bee-roster', bees, b => b.rarity === rarity);
    for (const color of beeColors) {
      add(`bee-rarity-${slug(rarity)}-${slug(color)}`, `Name a ${color.toLowerCase()} bee in the ${rarity} rarity tier.`, 'Bees',
        rarity === 'Event' || rarity === 'Mythic' ? 'Advanced' : 'Intermediate', 'bee-roster', bees, b => b.rarity === rarity && b.color === color);
    }
  }
  for (const color of beeColors) {
    add(`bee-color-${slug(color)}`, `Name a ${color.toLowerCase()} bee.`, 'Bees', 'Beginner', 'bee-roster', bees, b => b.color === color);
  }
  const statQuestions = [
    ['attack', 5, 'at least 5 base attack', 'Advanced'],
    ['speed', 18, 'at least 18 base movespeed', 'Expert'],
  ] as const;
  for (const [stat, min, label, level] of statQuestions) {
    add(`bee-stat-${stat}`, `Name a bee with ${label}.`, 'Bees', level, 'bee-base-stats', bees,
      b => (b[stat] ?? -1) >= min);
  }
  for (const ability of entities('ability')) {
    add(`bee-${ability.id.replace(':', '-')}`, `Name a bee that naturally produces the ${ability.name} token, including gifted bees.`,
      'Bees', 'Advanced', ability.id, bees, b => b.abilities?.includes(ability.id) ?? false, [ability]);
  }
  for (const stat of distinct(entities('bonus').map(bonus => bonus.stat))) {
    const bonuses = entities('bonus').filter(bonus => bonus.stat === stat);
    const ids = new Set(bonuses.map(bonus => bonus.id));
    add(`bee-gifted-${slug(stat)}`, `Name a bee whose Gifted Hive Bonus affects ${stat}.`,
      'Bees', 'Expert', 'bee-gifted', bees, b => !!b.giftedBonus && ids.has(b.giftedBonus), bonuses);
  }

  const mountain = entities('field').filter(field => field.area === 'mountain');
  for (const gate of distinct(mountain.map(field => field.gate)).filter(value => value !== undefined)) {
    add(`field-gate-${gate}`, gate === 0 ? 'Name a pollen field in the Starter Zone.' : `Name a mountain field whose gate requires exactly ${gate} bees.`,
      'Fields', gate < 10 ? 'Beginner' : 'Intermediate', 'mountain-fields', mountain, f => f.gate === gate);
  }
  for (const color of flowerColors) {
    add(`field-flower-${color}`, `Name a mountain field that can naturally contain ${color} flowers.`,
      'Fields', 'Beginner', 'mountain-fields', mountain, f => (f.flowers?.[color] ?? 0) > 0);
    add(`field-mostly-${color}`, `Name a mountain field where more than half of the flowers are typically ${color}.`,
      'Fields', 'Intermediate', 'mountain-fields', mountain, f => (f.flowers?.[color] ?? 0) > 50);
    add(`field-no-${color}`, `Name a mountain field with no naturally occurring ${color} flowers.`,
      'Fields', 'Advanced', 'mountain-fields', mountain, f => f.flowers?.[color] === 0);
  }
  add('field-all-colors', 'Name a mountain field that naturally grows all three flower colors.', 'Fields', 'Intermediate',
    'mountain-fields', mountain, f => !!f.flowers && flowerColors.every(color => (f.flowers?.[color] ?? 0) > 0));

  const equipment = entities('equipment');
  for (const tool of equipment.filter(entity => entity.recipe)) {
    const recipe = tool.recipe ?? [];
    add(`equipment-recipe-${tool.id.split(':')[1]}`, `Name a material other than Honey used to craft the ${tool.name}.`, 'Equipment',
      (tool.honey ?? 0) >= 10_000_000_000 ? 'Endgame' : 'Expert', tool.id, entities('item').filter(item => recipe.some(entry => entry.item === item.id)), () => true, [tool]);
  }
  const collectors = equipment.filter(entity => entity.family === 'pollen collector');
  for (const shop of distinct(collectors.map(entity => entity.shop)).filter(value => value !== undefined)) {
    add(`equipment-collectors-${slug(shop)}`, `Name a pollen collector sold in the ${shop}.`, 'Equipment',
      shop === 'Noob Shop' ? 'Beginner' : 'Intermediate', 'collector-shops', collectors, e => e.shop === shop);
  }
  const items = entities('item');
  for (const family of distinct(items.map(entity => entity.family)).filter(family => family !== 'material')) {
    add(`item-family-${slug(family)}`, `Name an item in the ${family} family.`, 'Items',
      family === 'Field Dice' || family === 'Treats' ? 'Beginner' : 'Intermediate', `item-family:${family}`, items, e => e.family === family);
  }
  for (const item of items.filter(entity => entity.recipe)) {
    add(`item-recipe-${item.id.split(':')[1]}`, `Name an ingredient used in the Blender recipe for ${item.name}.`, 'Items', 'Expert',
      item.id, items.filter(e => item.recipe?.some(entry => entry.item === e.id)), () => true, [item]);
  }

  const mobs = entities('mob');
  const regulars = mobs.filter(m => m.role === 'field mob');
  for (const mob of regulars.filter(m => m.drops)) {
    add(`mob-loot-${mob.id.split(':')[1]}`, `Name a non-seasonal item that ${mob.name} can drop, excluding Honey, Battle Points, bond and stickers.`,
      'Mobs and bosses', 'Advanced', mob.id, items.filter(item => mob.drops?.includes(item.id)), () => true, [mob]);
  }
  for (const item of items.filter(item => mobs.some(m => m.drops?.includes(item.id)))) {
    add(`mob-drops-${item.id.split(':')[1]}`, `Name a regular mountain field mob that can drop ${item.name} outside seasonal events.`,
      'Mobs and bosses', 'Expert', 'regular-mob-loot', regulars, m => m.drops?.includes(item.id) ?? false, [item]);
  }
  for (const field of mountain.filter(f => mobs.some(m => m.fields?.includes(f.id)))) {
    add(`mob-field-${field.id.split(':')[1]}`, `Name a regular field mob that spawns in ${field.name}.`, 'Mobs and bosses',
      'Intermediate', 'regular-mob-fields', regulars, m => m.fields?.includes(field.id) ?? false, [field]);
  }
  add('mob-short-respawn', 'Name a regular mountain field mob that normally respawns within five minutes.', 'Mobs and bosses', 'Advanced',
    'regular-mob-fields', regulars, m => m.respawnMinutes !== undefined && m.respawnMinutes <= 5);

  const bears = entities('npc').filter(npc => npc.family === 'permanent main quest bear');
  add('npc-quest-bears', 'Name a permanent main-quest bear on the mountain.', 'NPCs', 'Beginner',
    'main-quest-bears', bears, npc => npc.questGiver);
  for (const gate of distinct(bears.map(npc => npc.gate)).filter(value => value !== undefined)) {
    add(`npc-quest-gate-${gate}`, gate === 0 ? 'Name a permanent main-quest bear in the Starter Zone.' :
      `Name a permanent main-quest bear whose location requires exactly ${gate} bees.`, 'NPCs', 'Intermediate',
      'main-quest-bears', bears, npc => npc.questGiver && npc.gate === gate);
  }
  const bosses = mobs.filter(mob => mob.role === 'boss' && mob.fields?.length);
  add('mob-field-bosses', 'Name a regular boss or mini-boss stationed in Stump Field or Coconut Field.', 'Mobs and bosses', 'Beginner',
    'regular-mob-fields', bosses, mob => mob.fields?.some(id => id === 'field:stump-field' || id === 'field:coconut-field') ?? false);
  const quests = entities('quest');
  for (const [giver, series, length] of [
    ['black-bear', 'Silver Egg', 6], ['mother-bear', 'main', 5], ['science-bear', 'main', 5],
    ['dapper-bear', 'main', 4], ['panda-bear', 'main', 5], ['spirit-bear', 'main', 4],
  ] as const) {
    const npc = lookup.get(`npc:${giver}`);
    if (!npc) continue;
    const steps = quests.filter(quest => quest.giver === npc.id && quest.series === series && quest.order <= length);
    add(`quest-first-${giver}`, `Name one of ${npc.name}’s first ${length} quests.`, 'Quests',
      giver === 'spirit-bear' ? 'Endgame' : 'Advanced',
      new Set(steps.map(quest => quest.order)).size === length && steps.length === length ? `first-quests:${giver}` : 'incomplete-quest-order', steps, () => true, [npc]);
  }

  const amulets = entities('amulet');
  for (const family of distinct(amulets.map(amulet => amulet.family))) {
    add(`amulet-family-${slug(family)}`, `Name a tier of ${family} Amulet.`, 'Amulets', 'Intermediate', 'amulet-tiers',
      amulets, amulet => amulet.family === family && !!amulet.tier);
  }
  for (const tier of distinct(amulets.map(amulet => amulet.tier)).filter(value => value !== undefined)) {
    add(`amulet-tier-${slug(tier)}`, `Name an amulet whose tier is ${tier}.`, 'Amulets',
      tier === 'Supreme' ? 'Expert' : 'Advanced', 'amulet-tiers', amulets, amulet => amulet.tier === tier);
  }
  add('amulet-star-20', 'Name a Star Amulet tier that requires at least 20 discovered gifted bee types.', 'Amulets', 'Endgame', 'star-minimums',
    amulets.filter(amulet => amulet.family === 'Star'), amulet => (amulet.minimum ?? 0) >= 20);
  add('amulet-ant-50', 'Name an Ant Amulet tier whose lower threshold is at least 50 ants defeated.', 'Amulets', 'Expert', 'ant-minimums',
    amulets.filter(amulet => amulet.family === 'Ant'), amulet => (amulet.minimum ?? 0) >= 50);

  const stickers = entities('sticker');
  for (const family of distinct(stickers.map(sticker => sticker.family))) {
    add(`sticker-family-${slug(family)}`, family === 'Sticker-Seeker hand reward pair' ? 'Name a hand-gesture sticker from the Sticker-Seeker reward pair.' : `Name a sticker in the ${family} set.`, 'Stickers', 'Advanced', `sticker-set:${family}`,
      stickers, sticker => sticker.family === family);
  }

  const memory = entities('mechanic').filter(mechanic => mechanic.family === 'Memory Match machine');
  for (const [min, label] of [[500_000, 'Intermediate'], [5_000_000, 'Expert']] as const) {
    add(`mechanic-memory-fee-${min}`, `Name a Memory Match variant that costs at least ${names(min)} Honey per play.`,
      'Game mechanics', label, 'memory-machines', memory, mechanic => (mechanic.fee ?? 0) >= min);
  }
  add('mechanic-8h-rematch', 'Name a Memory Match variant with an eight-hour cooldown.', 'Game mechanics', 'Advanced',
    'memory-machines', memory, mechanic => mechanic.cooldownMinutes === 480);
  const bombs = entities('ability').filter(ability => ability.family === 'bomb');
  add('mechanic-bomb-token', 'Name a Bee Ability token that collects nearby pollen with a bomb.', 'Game mechanics', 'Intermediate',
    'bomb-tokens', bombs, () => true);
  return candidates;
}
