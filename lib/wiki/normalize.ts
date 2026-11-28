import { normalizeAnswer } from '../game/schema';
import { knowledgeSchema, type Entity, type Knowledge } from './knowledge';

export const byId = <T extends { id: string }>(a: T, b: T) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function relations(entity: Entity): [id: string, kind: Entity['kind']][] {
  switch (entity.kind) {
    case 'bee': return [...(entity.abilities ?? []).map((id): [string, 'ability'] => [id, 'ability']),
      ...(entity.giftedBonus ? [[entity.giftedBonus, 'bonus'] as const].map(([id, kind]): [string, 'bonus'] => [id, kind]) : [])];
    case 'equipment':
    case 'item': return (entity.recipe ?? []).map(ingredient => [ingredient.item, 'item']);
    case 'mob': return [...(entity.fields ?? []).map((id): [string, 'field'] => [id, 'field']),
      ...(entity.drops ?? []).map((id): [string, 'item'] => [id, 'item'])];
    case 'quest': return [[entity.giver, 'npc'], ...(entity.rewards ?? []).map((id): [string, 'item'] => [id, 'item']),
      ...(entity.fields ?? []).map((id): [string, 'field'] => [id, 'field'])];
    default: return [];
  }
}

export function curatedKnowledge(raw: unknown): Knowledge {
  const data = knowledgeSchema.parse(raw);
  const lookup = new Map<string, Entity>();
  for (const entity of data.entities) {
    if (!entity.id.startsWith(`${entity.kind}:`) || lookup.has(entity.id)) throw new Error(`Invalid or duplicate entity ID: ${entity.id}`);
    if (entity.sources.some(source => !Object.hasOwn(data.sources, source))) throw new Error(`Unknown evidence for ${entity.id}`);
    if (!normalizeAnswer(entity.name)) throw new Error(`Invalid entity name: ${entity.id}`);
    const seen = new Set([normalizeAnswer(entity.name)]);
    entity.aliases = entity.aliases.filter(alias => {
      const key = normalizeAnswer(alias);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort();
    entity.sources = [...new Set(entity.sources)].sort();
    lookup.set(entity.id, entity);
  }
  for (const entity of data.entities) {
    for (const [target, kind] of relations(entity)) {
      if (target === entity.id || lookup.get(target)?.kind !== kind) throw new Error(`Invalid ${kind} reference ${target} in ${entity.id}`);
    }
  }
  return { ...data, sources: Object.fromEntries(Object.entries(data.sources).sort(([a], [b]) => a < b ? -1 : 1)),
    complete: data.complete.toSorted(), entities: data.entities.toSorted(byId) };
}
