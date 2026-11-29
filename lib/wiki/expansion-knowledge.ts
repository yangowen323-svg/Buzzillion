import { z } from 'zod';
import { categories, generatedDifficulty } from '../game/schema';
import { evidenceSchema } from './knowledge';

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const entityId = z.string().regex(/^[a-z]+:[a-z0-9]+(?:-[a-z0-9]+)*$/);
const text = z.string().trim().min(1);
const references = z.array(slug).min(1);
export const versionSensitivities = ['stable', 'patch-sensitive', 'historical'] as const;

const row = z.object({
  id: entityId,
  sources: references.optional(),
  facts: z.array(slug).min(1),
});

const table = z.object({
  id: slug,
  sources: references,
  rows: z.array(row).min(2),
});

const template = z.object({
  id: slug,
  version: z.number().int().positive().default(1),
  table: slug,
  prompt: text,
  category: z.enum(categories),
  difficulty: z.enum(generatedDifficulty),
  versionSensitivity: z.enum(versionSensitivities).default('stable'),
  facts: z.array(slug).min(1),
  exclude: z.array(slug).default([]),
});

export const expansionKnowledgeSchema = z.object({
  asOf: z.iso.date(),
  sources: z.record(slug, evidenceSchema),
  entities: z.array(z.object({ id: entityId, name: text, aliases: z.array(text).default([]), sources: references })),
  tables: z.array(table).min(1),
  templates: z.array(template),
});

export type ExpansionKnowledge = z.infer<typeof expansionKnowledgeSchema>;
export type ExpansionTemplate = z.infer<typeof template>;
