import { z } from 'zod';

export const abilityIds = ['haste','focus','inspire','shield','mark','conversion'] as const;
export const abilityId = z.enum(abilityIds);
export type Ability = z.infer<typeof abilityId>;
export const loadoutSchema = z.array(abilityId).length(3).refine(ids => new Set(ids).size === 3);
export type Loadout = z.infer<typeof loadoutSchema>;

export const presets: Record<string, Loadout> = {
  'First flight': ['haste','focus','shield'],
  'Rare finds': ['inspire','mark','conversion'],
  'Steady hands': ['haste','shield','conversion'],
};

export const abilityInfo: Record<Ability, { title: string; describe: (power: number) => string }> = {
  haste: { title:'Haste', describe:n=>`Add ${n} seconds to your answering deadline this round.` },
  focus: { title:'Focus', describe:n=>`Gain ${n}% of your rarity score on a correct answer this round.` },
  inspire: { title:'Inspire', describe:()=> 'See the first letter of one valid answer for this question.' },
  shield: { title:'Honey Shield', describe:n=>`Earn ${n} points if you miss this round. Your streak still resets.` },
  mark: { title:'Honey Mark', describe:n=>`Add ${n}% of the part of your rarity score above 40 this round.` },
  conversion: { title:'Conversion', describe:n=>`During the final reveal, turn each energy left after the cost into ${n} points.` },
};

export const enhancedAchievements = [
  ['first-enhanced','First Enhanced Flight','Complete a verified Enhanced match.'],
  ['hive-regular','Hive Regular','Complete 10 verified Enhanced matches.'],
  ['on-a-roll','On a Roll','Answer five questions correctly in a row.'],
  ['flawless-flight','Flawless Flight','Answer every question correctly in one match.'],
  ['honey-burst','Honey Burst','Earn at least 620 points in one match.'],
  ['toolkit','Full Toolkit','Use all six abilities across verified matches.'],
  ['tactical-bee','Tactical Bee','Activate abilities 25 times in verified matches.'],
  ['sweet-finish','Sweet Finish','Use Conversion in three verified matches.'],
  ['hive-champion','Hive Champion','Win a qualifying Enhanced multiplayer match.'],
  ['winging-it','Winging It','Complete verified Solo, Private, and Casual Enhanced matches.'],
] as const;

export type AbilityRule = { cost: number; power: number; cooldown: number };
export type Balance = {
  start_energy: number; capacity: number; correct_energy: number; rare_energy: number; rare_weight: number;
  streak_step: number; streak_cap: number; abilities: Record<Ability, AbilityRule>;
};
export const betaBalance: Balance = {
  start_energy:3, capacity:10, correct_energy:1, rare_energy:1, rare_weight:15, streak_step:3, streak_cap:9,
  abilities: {
    haste:{cost:2,power:5,cooldown:1}, focus:{cost:3,power:25,cooldown:1}, inspire:{cost:2,power:1,cooldown:1},
    shield:{cost:2,power:20,cooldown:1}, mark:{cost:4,power:50,cooldown:1}, conversion:{cost:1,power:2,cooldown:0},
  },
};

export type EnhancedView = {
  loadout: Loadout; balance: Balance; energy: number|null; streak: number; best: number; deadline: string|null;
  canPlay: boolean; conversion: number; converted:boolean; used: Ability|null; hint: string|null;
  last: Partial<Record<Ability,number>>; xp: number; won: boolean;
  breakdown: { round:number; rarity:number; ability:number; streak:number; energy:number }[];
};
export type EnhancedOverview = {
  account:boolean; loadout:Loadout; balance:Balance;
  stats:{ matches:number; best:number; average:number; streak:number; wins:number; xp:number };
  usage:Partial<Record<Ability,number>>; favorite:Ability|null;
  recent:{kind:'solo'|'private'|'casual';score:number;correct:number;rounds:number;streak:number;xp:number;won:boolean;completed_at:string}[];
  achievements:Record<string,string>;
};
