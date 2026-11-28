import { questionBankSchema, type Question } from '../game/schema';

type SeedAnswer = [label: string, weight: number, ...aliases: string[]];
const wiki = 'https://bee-swarm-simulator.fandom.com/wiki/';
const community = 'https://beeswarmsimulatorwiki.com/wiki/';

function seed(id: string, category: Question['category'], level: Question['difficulty'], prompt: string, url: string, answers: SeedAnswer[]): Question {
  return {
    id, category, difficulty: level, prompt,
    source: { url, verifiedOn: '2026-11-27' }, rarity: 'provisional',
    answers: answers.map(([label, weight, ...aliases]) => ({ label, weight, aliases })),
  };
}

export const seedQuestions = questionBankSchema.parse([
  seed('rare-bees', 'Bees', 'Easy', 'Name a bee in the Rare rarity tier.', wiki + 'Bees/Rare', [
    ['Bumble Bee', 83, 'bumble'], ['Looker Bee', 56, 'looker'], ['Stubborn Bee', 24, 'stubborn'], ['Rad Bee', 67, 'rad'],
    ['Cool Bee', 71, 'cool'], ['Brave Bee', 63, 'brave'], ['Hasty Bee', 57, 'hasty'], ['Bomber Bee', 58, 'bomber'], ['Rascal Bee', 39, 'rascal'],
  ]),
  seed('starter-fields', 'Fields', 'Easy', 'Name a pollen field in the Starter Zone.', wiki + 'Starter_Zone', [
    ['Sunflower Field', 94, 'sunflower'], ['Dandelion Field', 66, 'dandelion'], ['Mushroom Field', 63, 'mushroom'],
    ['Blue Flower Field', 45, 'blue flower', 'blue flowers'], ['Clover Field', 54, 'clover'],
  ]),
  seed('pro-collectors', 'Equipment', 'Medium', 'Name a pollen collector sold in the Pro Shop.', 'https://bssmeta.org/guides/gear', [
    ['Super-Scooper', 60, 'super scoop'], ['Pulsar', 40], ['Electro-Magnet', 47, 'electric magnet'], ['Scissors', 30], ['Honey Dipper', 78],
  ]),
  seed('field-dice', 'Items', 'Medium', 'Name one of the three kinds of Field Dice.', wiki + 'Items', [
    ['Field Dice', 90, 'dice'], ['Smooth Dice', 52, 'smooth field dice'], ['Loaded Dice', 64, 'loaded field dice'],
  ]),
  seed('field-bosses', 'Mobs and bosses', 'Easy', 'Name the regular boss of Coconut Field or Stump Field.', community + 'mobs/', [
    ['Coconut Crab', 82, 'crab'], ['Stump Snail', 75, 'snail'],
  ]),
  seed('quest-bears', 'NPCs', 'Easy', 'Name a quest-giving bear with a permanent spot in the Starter Zone.', wiki + 'Starter_Zone', [
    ['Black Bear', 93, 'blackbear'], ['Mother Bear', 58, 'mom bear', 'mama bear'], ['Brown Bear', 69, 'brownbear'],
  ]),
  seed('black-bear-early', 'Quests', 'Hard', 'Name one of Black Bear’s first three quests.', 'https://bssmeta.org/database/npcs/black-bear', [
    ['Sunflower Start', 76], ['Dandelion Deed', 50], ['Pollen Fetcher', 20],
  ]),
  seed('star-amulets', 'Amulets', 'Medium', 'Name any tier of Star Amulet.', wiki + 'Star_Amulet', [
    ['Bronze Star Amulet', 59, 'bronze', 'bronze star'], ['Silver Star Amulet', 48, 'silver', 'silver star'],
    ['Gold Star Amulet', 52, 'gold', 'gold star'], ['Diamond Star Amulet', 47, 'diamond', 'diamond star'],
    ['Supreme Star Amulet', 82, 'supreme', 'supreme star', 'SSA'],
  ]),
  seed('hand-stickers', 'Stickers', 'Hard', 'Name a hand-gesture sticker from the Sticker-Seeker reward pair.', wiki + 'Sticker-Seeker_Quest_Machine', [
    ['Thumbs Up Hand', 54, 'thumbs up', 'thumb up hand'], ['Peace Sign Hand', 34, 'peace sign', 'peace hand'],
  ]),
  seed('ability-bombs', 'Game mechanics', 'Medium', 'Name a Bee Ability token that collects nearby pollen with a bomb.', wiki + 'Ability_Tokens', [
    ['Buzz Bomb', 71], ['Buzz Bomb+', 48, 'buzz bomb plus'], ['Blue Bomb', 63], ['Blue Bomb+', 39, 'blue bomb plus'], ['Red Bomb', 63], ['Red Bomb+', 40, 'red bomb plus'],
  ]),
  seed('mythic-bees', 'Bees', 'Medium', 'Name a Mythic bee.', 'https://beeswarmsimulator.org/bees?rarity=mythic', [
    ['Buoyant Bee', 71, 'buoyant', 'boyant bee'], ['Fuzzy Bee', 79, 'fuzzy'], ['Precise Bee', 67, 'precise'],
    ['Spicy Bee', 63, 'spicy'], ['Tadpole Bee', 83, 'tadpole'], ['Vector Bee', 52, 'vector'],
  ]),
  seed('tree-fields', 'Fields', 'Easy', 'Name a field with “Tree” or “Stump” in its name.', community + 'fields/', [
    ['Pine Tree Forest', 74, 'pine tree', 'pine forest'], ['Stump Field', 79, 'stump'],
  ]),
]);
