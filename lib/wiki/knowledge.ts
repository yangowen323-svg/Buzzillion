import { z } from 'zod';

const text = z.string().trim().min(1);
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const id = z.string().regex(/^[a-z]+:[a-z0-9]+(?:-[a-z0-9]+)*$/);
const number = z.number().nonnegative();
const integer = number.int();
const links = z.array(id);
export const beeRarities = ['Common', 'Rare', 'Epic', 'Legendary', 'Mythic', 'Event'] as const;
export const flowerColors = ['white', 'red', 'blue'] as const;
export const beeColors = ['Colorless', 'Red', 'Blue'] as const;

export const evidenceSchema = z.object({
  url: z.url({ protocol: /^https$/ }),
  retrievedAt: z.iso.datetime(),
  publisher: text,
  reuse: z.enum(['factual-reference', 'CC-BY-SA-3.0']),
  revision: z.number().int().positive().optional(),
});

const base = z.object({
  id, name: text, aliases: z.array(text).default([]),
  sources: z.array(z.string().regex(slug)).min(1),
  status: z.enum(['verified', 'review', 'obsolete']).default('verified'),
});

const recipe = z.array(z.object({ item: id, quantity: z.number().positive() })).min(1).refine(
  entries => new Set(entries.map(entry => entry.item)).size === entries.length, 'Ingredient IDs must be unique.',
);

export const entitySchema = z.discriminatedUnion('kind', [
  base.extend({ kind: z.literal('bee'), rarity: z.enum(beeRarities), color: z.enum(beeColors),
    attack: number.optional(), speed: number.optional(), energy: z.union([number, z.literal('unlimited')]).optional(),
    gather: integer.optional(), abilities: links.optional(), giftedBonus: id.optional() }),
  base.extend({ kind: z.literal('ability'), family: z.enum(['bomb', 'boost', 'other']) }),
  base.extend({ kind: z.literal('bonus'), stat: text, value: z.number(), unit: z.enum(['percent', 'multiplier', 'flat']) }),
  base.extend({ kind: z.literal('field'), area: z.enum(['mountain', 'challenge', 'hub']), gate: integer.optional(),
    flowers: z.object({ white: number.max(100), red: number.max(100), blue: number.max(100) }).refine(
      f => Math.abs(f.white + f.red + f.blue - 100) < .15, 'Flower percentages should sum to 100.',
    ).optional() }),
  base.extend({ kind: z.literal('equipment'), family: text, shop: text.optional(), honey: integer.optional(), recipe: recipe.optional() }),
  base.extend({ kind: z.literal('item'), family: text, consumable: z.boolean().optional(), recipe: recipe.optional() }),
  base.extend({ kind: z.literal('mob'), role: z.enum(['field mob', 'boss', 'challenge enemy']),
    level: integer.optional(), fields: links.optional(), drops: links.optional(), respawnMinutes: number.optional() }),
  base.extend({ kind: z.literal('npc'), family: text, gate: integer.optional(), questGiver: z.boolean() }),
  base.extend({ kind: z.literal('quest'), giver: id, series: text, order: z.number().int().positive(), rewards: links.optional(), fields: links.optional() }),
  base.extend({ kind: z.literal('amulet'), family: text, tier: text.optional(), minimum: integer.optional(), condition: text.optional() }),
  base.extend({ kind: z.literal('sticker'), family: text, method: text.optional() }),
  base.extend({ kind: z.literal('mechanic'), family: text, gate: integer.optional(), fee: integer.optional(), cooldownMinutes: number.optional() }),
]);

export const knowledgeSchema = z.object({
  version: z.literal(1), asOf: z.iso.date(),
  sources: z.record(z.string().regex(slug), evidenceSchema).refine(sources => Object.keys(sources).length > 0),
  complete: z.array(text).refine(keys => new Set(keys).size === keys.length),
  entities: z.array(entitySchema).min(1),
});
export type Entity = z.infer<typeof entitySchema>;
export type EntityOf<K extends Entity['kind']> = Extract<Entity, { kind: K }>;
export type Knowledge = z.infer<typeof knowledgeSchema>;
